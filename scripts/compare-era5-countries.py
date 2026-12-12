"""Pilot only: compare calculated ERA5 country temperatures to published averages.

Requires requests, netCDF4, numpy, pyproj, pyshp, shapely >= 2.1, and matplotlib >= 3.7.
Run from the repository with python scripts/compare-era5-countries.py.
Use --include-iea to include the IEA/CMCC surface-weighted series in a local comparison.
Downloads, comparison.json, and comparison.png stay in --output-dir (system temp by default).
"""

import argparse
import csv
from datetime import date
from io import BytesIO, StringIO
import json
from pathlib import Path
from tempfile import gettempdir
from zipfile import ZipFile

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from netCDF4 import Dataset, num2date
import numpy as np
from pyproj import Transformer
import requests
import shapefile
import shapely
from shapely.geometry import shape


ROOT = Path(__file__).resolve().parents[1]
COUNTRIES = {"DEU": ("DE", "Germany"), "BRA": ("BR", "Brazil"), "MUS": ("MU", "Mauritius")}
ERA5_URL = "https://apcc21.org/clikapi/download/ERA5/MONTHLY/single/t2m/t2m_{year}.nc"
BORDERS_URL = "https://naturalearth.s3.amazonaws.com/5.1.1/10m_cultural/ne_10m_admin_0_countries.zip"
CCKP_URL = ("https://cckpapi.worldbank.org/cckp/v1/"
            "era5-x0.25_timeseries_tas_timeseries_monthly_1950-2025_mean_historical_era5_x0.25_mean/"
            "{country}?_format=json")
IEA_URL = ("https://ieaweatherdata.blob.core.windows.net/repository/National%20data/Monthly%20values/"
           "CSV/IEA_CMCC_Temperaturemonthlyworldallmonths.csv")


def download(session, url, path):
    if path.exists():
        return path
    print(f"Downloading {path.name}", flush=True)
    partial = path.with_suffix(path.suffix + ".part")
    try:
        with session.get(url, stream=True, timeout=(15, 60)) as response:
            response.raise_for_status()
            with partial.open("wb") as file:
                for block in response.iter_content(2**20):
                    file.write(block)
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)
    return path


def read_borders(path):
    stem = "ne_10m_admin_0_countries"
    with ZipFile(path) as archive, shapefile.Reader(
        shp=BytesIO(archive.read(stem + ".shp")), dbf=BytesIO(archive.read(stem + ".dbf"))
    ) as reader:
        borders = {}
        for record in reader.iterShapeRecords(fields=["ISO_A3"]):
            code = record.record["ISO_A3"]
            if code in COUNTRIES:
                if code in borders:
                    raise ValueError(f"Duplicate border for {code}")
                borders[code] = shapely.make_valid(shape(record.shape.__geo_interface__))
    if borders.keys() != COUNTRIES.keys():
        raise ValueError("A requested country is missing from Natural Earth")
    return borders


def country_weights(country, lat, lon):
    west, south, east, north = country.bounds
    half = 0.125
    rows = np.flatnonzero((lat + half > south) & (lat - half < north))
    cols = np.flatnonzero((lon + half > west) & (lon - half < east))
    x, y = np.meshgrid(lon[cols], lat[rows])
    project = Transformer.from_crs("EPSG:4326", "EPSG:6933", always_xy=True).transform
    left, bottom = project(x - half, y - half)
    right, top = project(x + half, y + half)
    cells = shapely.box(left, bottom, right, top)
    land = shapely.transform(country, project, interleaved=False)
    # Intersect in equal-area coordinates so high-latitude cells don't get too much weight.
    shapely.prepare(land)
    inside = shapely.covers(land, cells)
    edge = (~inside) & shapely.intersects(land, cells)
    weights = np.zeros(x.shape)
    weights[inside] = shapely.area(cells[inside])
    weights[edge] = shapely.area(shapely.intersection(land, cells[edge]))
    if abs(weights.sum() / land.area - 1) > 1e-6:
        raise ValueError("Grid weights do not cover the country")
    return rows, cols, weights


def read_era5(paths, borders):
    result = {code: {} for code in borders}
    grid = None
    for path in paths:
        with Dataset(path) as data:
            lat, lon = (np.asarray(data[name][:]) for name in ("latitude", "longitude"))
            lon = (lon + 180) % 360 - 180
            if grid is None:
                if any(not np.allclose(np.diff(np.sort(axis)), 0.25) for axis in (lat, lon)):
                    raise ValueError("Expected a regular 0.25-degree ERA5 grid")
                grid = lat, lon
                weights = {code: country_weights(border, lat, lon) for code, border in borders.items()}
            elif any(not np.array_equal(a, b) for a, b in zip(grid, (lat, lon))):
                raise ValueError("ERA5 grid changed between files")

            time = data["time"]
            months = [f"{d.year:04d}-{d.month:02d}" for d in num2date(time[:], time.units, getattr(time, "calendar", "standard"))]
            t2m = data["t2m"]
            if t2m.units != "K":
                raise ValueError("Expected temperatures in Kelvin")
            for code, (rows, cols, area) in weights.items():
                if t2m.dimensions == ("time", "expver", "latitude", "longitude"):
                    versions = [int(value) for value in data["expver"][:]]
                    if not set(versions) <= {1, 5}:
                        raise ValueError(f"Unexpected ERA5 versions: {versions}")
                    field = np.full((len(months), *area.shape), np.nan)
                    for version in sorted(versions, reverse=True):
                        values = t2m[:, versions.index(version), rows, cols].astype("float64").filled(np.nan)
                        field = np.where(np.isfinite(values), values, field)
                elif t2m.dimensions == ("time", "latitude", "longitude"):
                    field = t2m[:, rows, cols].astype("float64").filled(np.nan)
                else:
                    raise ValueError(f"Unexpected ERA5 dimensions: {t2m.dimensions}")
                used = area > 0
                means = np.average(field[:, used], axis=1, weights=area[used]) - 273.15
                if not np.all(np.isfinite(means)):
                    raise ValueError(f"{path.name}: incomplete coverage for {code}")
                for month, mean in zip(months, means):
                    if month in result[code]:
                        raise ValueError(f"Duplicate ERA5 month: {month}")
                    result[code][month] = float(mean)
        print(f"Aggregated {path.name}: {months[0]} through {months[-1]}", flush=True)
    footprints = {code: {"land_km2": float(area.sum() / 1e6), "cells": int(np.count_nonzero(area)),
                         "largest_cell_share": float(area.max() / area.sum())}
                  for code, (_, _, area) in weights.items()}
    return result, footprints


def read_cru(iso2):
    snapshot = json.loads((ROOT / "data" / "country-temperature" / f"{iso2}.json").read_text(encoding="utf-8"))
    rows = np.loadtxt(StringIO(snapshot["text"]), skiprows=4, usecols=range(13))
    return {f"{int(row[0]):04d}-{month:02d}": float(row[month]) for row in rows
            for month in range(1, 13) if row[month] != -999}, snapshot["release"]


def read_iea(path):
    result = {code: {} for code in COUNTRIES}
    with path.open(encoding="utf-8-sig", newline="") as file:
        rows = csv.reader(file)
        metadata = {}
        for row in rows:
            if row == ["Territory", "SHORTNAME", "ISO3", "Date", "Temperature"]:
                break
            if len(row) >= 2:
                metadata[row[0]] = row[1]
        else:
            raise ValueError("Missing IEA temperature columns")
        if metadata.get("Unit") != "C" or metadata.get("Averaging method") != "Surface":
            raise ValueError("Expected IEA surface-weighted temperatures in Celsius")
        for _, _, code, timestamp, value in filter(None, rows):
            if code in result and value:
                month = date.fromisoformat(timestamp).strftime("%Y-%m")
                if month in result[code]:
                    raise ValueError(f"Duplicate IEA month for {code}: {month}")
                result[code][month] = float(value)
    return result


def errors(era5, reference):
    return {month: era5[month] - reference[month] for month in sorted(era5.keys() & reference.keys())}


def stats(difference):
    values = np.asarray(list(difference.values()))
    if len(values) < 12:
        raise ValueError("Too few overlapping months")
    return {"first": min(difference), "last": max(difference), "months": len(values),
            "bias_c": float(values.mean()), "mae_c": float(np.abs(values).mean())}


def plot(results, output):
    fig, axes = plt.subplots(len(results), 2, figsize=(12, 8), sharex=True, layout="constrained")
    fig.suptitle("Country temperatures: calculated ERA5 vs ready-made averages", fontweight="bold")
    axes[0, 0].set_title("Monthly mean air temperature")
    axes[0, 1].set_title("Calculated ERA5 minus reference")
    styles = {"era5": ("Calculated ERA5", "#272727", "-"),
              "cckp": ("World Bank ERA5", "#117f84", "-"),
              "cru": ("CRU-CY", "#ab4c25", "--"),
              "iea": ("IEA/CMCC ERA5", "#345eac", "-.")}
    handles = {}

    def line(ax, series, key):
        label, color, linestyle = styles[key]
        handle, = ax.plot([date.fromisoformat(month + "-01") for month in series], list(series.values()),
                          color=color, label=label, linestyle=linestyle, linewidth=1.2, alpha=0.9)
        handles.setdefault(key, handle)

    for entry, (left, right) in zip(results.values(), axes):
        for key, series in entry["series_c"].items():
            line(left, series, key)
            if key != "era5":
                line(right, errors(entry["series_c"]["era5"], series), key)
        left.set_ylabel(entry["country"] + " (\u00b0C)")
        right.axhline(0, color="#888888", linewidth=0.7, zorder=0)
        right.set_ylabel("\u0394 \u00b0C")
        for ax in (left, right):
            ax.grid(color="#e0e0e0", linewidth=0.5)
    fig.legend(handles=list(handles.values()), loc="outside lower center", ncols=len(handles), frameon=False)
    fig.savefig(output, dpi=150)
    plt.close(fig)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--first-year", type=int, default=2021)
    parser.add_argument("--last-year", type=int, default=2026)
    parser.add_argument("--output-dir", type=Path, default=Path(gettempdir()) / "climate-era5-country-pilot")
    parser.add_argument("--include-iea", action="store_true")
    args = parser.parse_args()
    if args.first_year > args.last_year:
        parser.error("--first-year must not be after --last-year")
    output = args.output_dir
    output.mkdir(parents=True, exist_ok=True)

    with requests.Session() as session:
        borders = read_borders(download(session, BORDERS_URL, output / "natural-earth-5.1.1.zip"))
        files = [download(session, ERA5_URL.format(year=year), output / f"t2m_{year}.nc")
                 for year in range(args.first_year, args.last_year + 1)]
        era5, footprints = read_era5(files, borders)
        iea = read_iea(download(session, IEA_URL, output / "iea-monthly.csv")) if args.include_iea else {}
        results = {}
        for code, (iso2, country) in COUNTRIES.items():
            path = download(session, CCKP_URL.format(country=code), output / f"cckp-{code}.json")
            ready_made = json.loads(path.read_text(encoding="utf-8"))["data"][code]
            cru, release = read_cru(iso2)
            start = min(era5[code])
            end = max(era5[code])
            series = {"era5": dict(sorted(era5[code].items()))}
            references = {"cckp": ready_made, "cru": cru}
            if iea.get(code):
                references["iea"] = iea[code]
            for key, source in references.items():
                series[key] = {month: float(value) for month, value in sorted(source.items())
                               if start <= month <= end and value is not None}
            differences = {key: errors(series["era5"], series[key]) for key in references}
            shared = set.intersection(*(set(months) for months in differences.values()))
            results[code] = {"country": country, "grid": footprints[code], "series_c": series,
                             "available_through": {key: max(source) for key, source in references.items()},
                             "comparison": {key: stats(months) for key, months in differences.items()},
                             "common_comparison": {key: stats({m: d for m, d in months.items() if m in shared})
                                                   for key, months in differences.items()}}
    sources = {"era5": ERA5_URL, "borders": BORDERS_URL, "cckp": CCKP_URL, "cru_release": release}
    if args.include_iea:
        sources["iea"] = IEA_URL
    report = {"sources": sources, "results": results}
    (output / "comparison.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    plot(results, output / "comparison.png")
    for entry in results.values():
        print(entry["country"], entry["grid"], entry["comparison"])
    print(f"Results: {output}")


if __name__ == "__main__":
    main()
