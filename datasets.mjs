import { getTemperatureDataUrl, parseTemperatureData } from './temperature-data.mjs';
import { parseGISSData } from './gistemp-data.mjs';
import { ERA5_SOURCE_URL, ERA5_BASELINE, parseEra5Data, parseEra5DailyData } from './era5-data.mjs';
import { CO2_DATA_URL, parseCO2MonthlyData } from './co2-data.mjs';
import { areAdjacentMonths } from './spiral-layout.mjs';
import { SEA_ICE_VOLUME_SCALE } from './dataset-display.mjs';
import { LOCAL_TEMPERATURE_SOURCE, parseLocalTemperatureData } from './local-temperature-data.mjs';
import { STATION_SOURCE, parseStationTemperatureData } from './station-temperature-data.mjs';
import { BERKELEY_COUNTRY_CREDIT, BERKELEY_COUNTRY_HREF, BERKELEY_COUNTRY_LICENSE, BERKELEY_COUNTRY_SOURCE,
    COUNTRY_SOURCE, parseCountryTemperatureData } from './country-temperature-data.mjs';
import { SEA_LEVEL_SOURCE_URL, fetchSeaLevelData, parseSeaLevelData } from './sea-level-data.mjs';
import { METHANE_DATA_URL, parseMethaneData } from './methane-data.mjs';
import { fetchSeaIceData, parseSeaIceData } from './sea-ice-data.mjs';
import { SEA_ICE_VOLUME_DATA_URL, parseSeaIceVolumeData } from './sea-ice-volume-data.mjs';
import { OCEAN_PH_SOURCE_URL, parseOceanPhData } from './ocean-ph-data.mjs';

const gistempSource = 'https://data.giss.nasa.gov/gistemp/';
const gistemp = {
    id: 'temperature', title: 'Global Temperature', metricLabel: 'Anomaly',
    localPath: 'data/GLB.Ts+dSST.txt', remoteUrl: `${gistempSource}tabledata_v4/GLB.Ts+dSST.txt`,
    sourceLabel: 'NASA GISS', sourceHref: gistempSource, supportsInterpolation: true, parse: parseGISSData,
    description: 'Global surface temperature anomalies combining land air and ocean surface temperatures, relative to 1951-1980.'
};

function gistempHemisphere(id, region, hemisphere) {
    return {
        ...gistemp, id, title: `${hemisphere} Hemisphere Temperature`, metricLabel: `${hemisphere} Hemisphere Anomaly`,
        variantOf: 'temperature', variantLabel: `${hemisphere} Hemisphere`, snapshotOnly: true,
        localPath: `data/${region}.Ts+dSST.txt`, remoteUrl: `${gistempSource}tabledata_v4/${region}.Ts+dSST.txt`,
        sourceHref: `${gistempSource}data_v4.html`, parse: text => parseGISSData(text, region),
        description: `${hemisphere} Hemisphere surface temperature anomalies combining land air and ocean surface temperatures, relative to 1951-1980.`
    };
}

const era5 = {
    id: 'era5', title: 'Global Air Temperature', metricLabel: 'Air Temperature Anomaly',
    localPath: 'data/era5-temperature.json', snapshotOnly: true,
    sourceLabel: 'Copernicus Climate Pulse / ECMWF', sourceHref: ERA5_SOURCE_URL,
    supportsInterpolation: false, preserveMonthlyGaps: true, fileExtension: '.json',
    parse: parseEra5Data,
    description: `Global ERA5 air temperature anomalies since 1940, relative to ${ERA5_BASELINE}. The provisional tip averages reported days only. Contains modified Copernicus Climate Change Service information.`
};

export const DATASET_CONFIG = {
    local: {
        id: 'local', title: 'Local Temperature', metricLabel: 'Local Anomaly',
        sourceLabel: 'Open-Meteo / ERA5-Land', sourceHref: LOCAL_TEMPERATURE_SOURCE,
        supportsInterpolation: false, preserveMonthlyGaps: true, fileExtension: '.json',
        parse: (text, display = 'anomaly') => {
            try {
                const snapshot = typeof text === 'string' ? JSON.parse(text) : text;
                return snapshot.country ? parseCountryTemperatureData(snapshot, display)
                    : snapshot.adjustment === 'QCF' ? parseStationTemperatureData(snapshot, display) : parseLocalTemperatureData(snapshot, display);
            } catch { return []; }
        },
        description: 'Monthly temperature anomalies relative to the local 1951-1980 average for each calendar month. ERA5-Land reanalysis estimates at approximately 11 km resolution, provided by Open-Meteo. Location search: GeoNames. Data: CC BY 4.0.'
    },
    temperature: gistemp,
    temperaturenorth: gistempHemisphere('temperaturenorth', 'NH', 'Northern'),
    temperaturesouth: gistempHemisphere('temperaturesouth', 'SH', 'Southern'),
    era5,
    era5daily: {
        ...era5, id: 'era5daily', variantOf: 'era5', variantLabel: 'Daily', cadence: 'daily',
        title: 'Global Air Temperature (Daily)', localPath: 'data/era5-daily.json', parse: parseEra5DailyData,
        description: `Daily global ERA5 air temperature anomalies, relative to ${ERA5_BASELINE}. Recent values may be revised. Contains modified Copernicus Climate Change Service information.`
    },
    ocean: {
        id: "ocean",
        title: "Ocean Temperature",
        metricLabel: "Ocean Anomaly",
        localPath: "data/ocean-temperature.json",
        remoteUrl: () => getTemperatureDataUrl('ocean'),
        sourceLabel: "NOAA NCEI",
        sourceHref: "https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series",
        supportsInterpolation: false,
        fileExtension: ".json",
        parse: text => parseTemperatureData(text, 'ocean'),
        description: "Global ocean surface temperature anomalies from 1850, rebased from 1901-2000 to 1951-1980."
    },
    land: {
        id: "land",
        title: "Land Temperature",
        metricLabel: "Land Anomaly",
        localPath: "data/land-temperature.json",
        remoteUrl: () => getTemperatureDataUrl('land'),
        sourceLabel: "NOAA NCEI",
        sourceHref: "https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series",
        supportsInterpolation: false,
        fileExtension: ".json",
        parse: text => parseTemperatureData(text, 'land'),
        description: "Global land-only surface air temperature anomalies from 1850, rebased from 1901-2000 to 1951-1980."
    },
    arcticvolume: {
        id: "arcticvolume",
        title: "Arctic Sea Ice Volume",
        groupLabel: "Sea Ice",
        variantLabel: "Arctic volume",
        metricLabel: "Volume (10\u00b3 km\u00b3)",
        localPath: "data/piomas-monthly.txt",
        remoteUrl: SEA_ICE_VOLUME_DATA_URL,
        sourceLabel: "PIOMAS / Polar Science Center",
        sourceHref: "https://psc.apl.uw.edu/research/projects/arctic-sea-ice-volume-anomaly/",
        supportsInterpolation: false,
        preserveMonthlyGaps: true,
        kind: "sea-ice",
        seaIceScale: SEA_ICE_VOLUME_SCALE,
        parse: parseSeaIceVolumeData,
        description: "Arctic monthly sea ice volume since January 1979, in thousands of km\u00b3. PIOMAS combines a sea ice/ocean model with observations; volume is not directly measured. The provider reported an update interruption in March 2026. Missing months are not estimated."
    },
    arctic: {
        id: "arctic",
        title: "Arctic Sea Ice Extent",
        variantOf: "arcticvolume",
        variantLabel: "Arctic extent",
        metricLabel: "Extent (million km\u00b2)",
        localPath: "data/sea-ice-north.json",
        fetchRemote: fetchText => fetchSeaIceData('north', fetchText),
        sourceLabel: "NOAA/NSIDC",
        sourceHref: "https://nsidc.org/data/g02135/versions/4",
        supportsInterpolation: false,
        preserveMonthlyGaps: true,
        kind: "sea-ice",
        fileExtension: ".json",
        parse: text => parseSeaIceData(text, 'north'),
        description: "Arctic monthly sea ice extent since November 1978, in million km\u00b2 (Sea Ice Index v4). Extent counts ocean covered by at least 15% sea ice. Gaps mark missing observations."
    },
    antarctic: {
        id: "antarctic",
        title: "Antarctic Sea Ice Extent",
        variantOf: "arcticvolume",
        variantLabel: "Antarctic extent",
        metricLabel: "Extent (million km\u00b2)",
        localPath: "data/sea-ice-south.json",
        fetchRemote: fetchText => fetchSeaIceData('south', fetchText),
        sourceLabel: "NOAA/NSIDC",
        sourceHref: "https://nsidc.org/data/g02135/versions/4",
        supportsInterpolation: false,
        preserveMonthlyGaps: true,
        kind: "sea-ice",
        fileExtension: ".json",
        parse: text => parseSeaIceData(text, 'south'),
        description: "Antarctic monthly sea ice extent since November 1978, in million km\u00b2 (Sea Ice Index v4). Extent counts ocean covered by at least 15% sea ice. Gaps mark missing observations."
    },
    sealevel: {
        id: "sealevel",
        title: "Global Sea Level",
        metricLabel: "Change since 1993",
        localPath: "data/global-sea-level.json",
        fetchRemote: fetchSeaLevelData,
        sourceLabel: "CU Sea Level Research Group",
        sourceHref: SEA_LEVEL_SOURCE_URL,
        supportsInterpolation: false,
        preserveMonthlyGaps: true,
        fileExtension: ".json",
        parse: parseSeaLevelData,
        description: "Global mean sea-level change relative to the 1993 average, in mm. Monthly averages of CU satellite estimates, with seasonal signals retained and the source's GIA correction. The final source month is omitted as potentially incomplete. Recent values may be revised."
    },
    oceanph: {
        id: 'oceanph', title: 'Ocean Surface pH', metricLabel: 'Surface pH (total scale)',
        localPath: 'data/ocean-ph.json', snapshotOnly: true,
        sourceLabel: 'Copernicus Marine / LSCE', sourceHref: OCEAN_PH_SOURCE_URL,
        supportsInterpolation: false, preserveMonthlyGaps: true, fileExtension: '.json',
        parse: parseOceanPhData,
        description: 'Area-weighted monthly surface-ocean pH since 1985, on the total scale. Observation-based carbonate-system reconstructions, not direct pH measurements everywhere. Lower pH means greater acidity. Recent near-real-time estimates are provisional; reprocessed history replaces them when available. The radius uses a 7.95 display offset, not a climate baseline.'
    },
    co2: {
        id: "co2",
        title: "Global CO2",
        metricLabel: "CO2",
        localPath: "data/co2_mm_mlo.txt",
        remoteUrl: CO2_DATA_URL,
        sourceLabel: "NOAA GML",
        sourceHref: "https://gml.noaa.gov/ccgg/trends/mlo.html",
        supportsInterpolation: false,
        parse: parseCO2MonthlyData,
        description: "Monthly atmospheric CO2 concentrations at Mauna Loa, in parts per million."
    },
    methane: {
        id: "methane",
        title: "Global Methane",
        metricLabel: "CH4",
        localPath: "data/ch4_mm_gl.txt",
        remoteUrl: METHANE_DATA_URL,
        sourceLabel: "NOAA GML",
        sourceHref: "https://gml.noaa.gov/ccgg/trends_ch4/",
        supportsInterpolation: false,
        preserveMonthlyGaps: true,
        parse: parseMethaneData,
        description: "Global monthly mean atmospheric methane (CH4) from marine surface sites since July 1983, in ppb. Recent values are preliminary. Radius starts at 1500 ppb for display, not a climate baseline."
    }
};

export function getDatasetByKey(datasetKey) {
    return Object.hasOwn(DATASET_CONFIG, datasetKey) ? DATASET_CONFIG[datasetKey] : undefined;
}

export function getDatasetPresentation(datasetKey, { mode = 'station', snapshot = null, temperatureDisplay = 'anomaly' } = {}) {
    let dataset = getDatasetByKey(datasetKey);
    const absolute = temperatureDisplay === 'temperature';
    if (datasetKey === 'local' && absolute) {
        dataset = { ...dataset, metricLabel: 'Local Temperature',
            description: 'Monthly mean air temperatures in \u00b0C. ERA5-Land reanalysis estimates at approximately 11 km resolution, provided by Open-Meteo. Location search: GeoNames. Data: CC BY 4.0.' };
    }
    if (datasetKey === 'local' && (snapshot?.station || (!snapshot && mode === 'station'))) {
        dataset = { ...dataset, metricLabel: absolute ? 'Station Temperature' : 'Station Anomaly', sourceLabel: 'NOAA GHCN-Monthly v4', sourceHref: STATION_SOURCE,
            description: 'Monthly weather station observations, adjusted by NOAA for discontinuities such as station moves and instrument changes. '
                + (absolute ? 'Monthly mean air temperatures in \u00b0C. ' : 'Anomalies are relative to this station\'s 1951-1980 average for each calendar month. ')
                + 'Missing months remain gaps. Location search: Open-Meteo / GeoNames.' };
    } else if (datasetKey === 'local' && (snapshot?.country || (!snapshot && mode === 'country'))) {
        const berkeley = snapshot?.source === BERKELEY_COUNTRY_SOURCE;
        dataset = { ...dataset, metricLabel: absolute ? 'Country Temperature' : 'Country Anomaly',
            sourceLabel: berkeley ? BERKELEY_COUNTRY_CREDIT : 'CRU-CY / University of East Anglia',
            sourceHref: berkeley ? BERKELEY_COUNTRY_HREF : COUNTRY_SOURCE,
            ...(berkeley && { licenseHref: BERKELEY_COUNTRY_LICENSE }),
            description: (berkeley ? 'Berkeley Earth BEST-HR beta estimates from weather station records, '
                : 'Area-weighted monthly country temperatures from CRU-CY, ')
                + (absolute ? 'shown as monthly means in \u00b0C. ' : 'relative to the country\'s 1951-1980 average for each calendar month. ')
                + (berkeley ? 'Provider-defined land regions. Missing months remain gaps. Early estimates can have greater uncertainty.'
                    : 'Provider-defined land regions; some islands and overseas territories are separate. Updated annually. Where observations are sparse, CRU can substitute climatological values; a complete series does not imply complete observational coverage.') };
    }
    return dataset;
}

export function parseDatasetData(text, datasetKey, temperatureDisplay = 'anomaly') {
    const dataset = getDatasetByKey(datasetKey);
    return (datasetKey === 'local' ? dataset?.parse(text, temperatureDisplay) : dataset?.parse(text)) ?? [];
}

export function hasUsableData(data) {
    return Array.isArray(data) && data.some((entry) => {
        return entry
            && Number.isFinite(entry.year)
            && Array.isArray(entry.anomalies)
            && entry.anomalies.some(Number.isFinite);
    });
}

export function getObservationTime(entry, index) {
    const fraction = entry.fractions?.[index];
    return entry.year + (Number.isFinite(fraction) ? fraction : index / entry.anomalies.length);
}

export function hasRenderableData(data, preserveMonthlyGaps = false) {
    let previous = NaN;
    for (const entry of data) {
        for (let index = 0; index < entry.anomalies.length; index++) {
            const time = Number.isFinite(entry.anomalies[index]) ? getObservationTime(entry, index) : NaN;
            if (time > previous && (!preserveMonthlyGaps || areAdjacentMonths(previous, time))) return true;
            previous = time;
        }
    }
    return false;
}
