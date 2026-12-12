# Climate Spiral

Explore monthly climate measurements in an interactive 3D spiral. Each turn represents one year; distance from the center and color show the selected value. Switch to **Unwrapped** to compare the months of different years as stacked lines.

[Open the live app](https://www.climatespiral.com/)

## Examples

### Global Temperature

<!-- README_VIDEO_TOP_START -->
https://github.com/user-attachments/assets/921d4d5e-8a83-4c69-acdc-2a3634d8a470
<!-- README_VIDEO_TOP_END -->
<!-- README_VIDEO_UPDATED: 2026-12 -->


<!-- README_VIDEO_BOTTOM_START -->
<!-- README_VIDEO_DATASET: land -->
**Land Temperature**

https://github.com/user-attachments/assets/e2968b8d-5501-44ba-ba28-1cd563d8dee5
<!-- README_VIDEO_BOTTOM_END -->

## Datasets

| Dataset | Monthly measurement | Source | Starts |
| --- | --- | --- | --- |
| Global Temperature | Combined land and ocean temperature anomaly, °C (global, North, or South) | [NASA GISTEMP](https://data.giss.nasa.gov/gistemp/data_v4.html) | 1880 |
| Global Air Temperature | Surface air temperature anomaly, °C; monthly with a provisional tip, or daily | [Copernicus Climate Pulse](https://pulse.climate.copernicus.eu/) | 1940 |
| Local Temperature | Monthly mean temperature or anomaly for a location, station, or country, °C | [Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api), [NOAA GHCN-Monthly](https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-monthly), [Berkeley Earth](https://berkeleyearth.org/data/), [CRU-CY](https://crudata.uea.ac.uk/cru/data/hrg/) | 1950 / station- or country-dependent |
| Ocean Temperature | Sea surface temperature anomaly, °C | [NOAA NCEI](https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series) | 1850 |
| Land Temperature | Land surface air temperature anomaly, °C | [NOAA NCEI](https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series) | 1850 |
| Arctic Sea Ice Extent | Extent, million km² | [NOAA/NSIDC](https://nsidc.org/data/g02135/versions/4) | 1978 |
| Antarctic Sea Ice Extent | Extent, million km² | [NOAA/NSIDC](https://nsidc.org/data/g02135/versions/4) | 1978 |
| Arctic Sea Ice Volume | Model-estimated volume, 10³ km³ | [PIOMAS](https://psc.apl.uw.edu/research/projects/arctic-sea-ice-volume-anomaly/) | 1979 |
| Global CO2 | Atmospheric concentration at Mauna Loa, ppm | [NOAA GML](https://gml.noaa.gov/ccgg/trends/mlo.html) | 1958 |
| Global Methane | Globally averaged marine surface concentration, ppb | [NOAA GML](https://gml.noaa.gov/ccgg/trends_ch4/) | 1983 |
| Global Sea Level | Change in global mean sea level, mm | [CU Sea Level Research Group](https://sealevel.colorado.edu/) | 1993 |
| Ocean Surface pH | Area-weighted reconstructed surface pH, total scale | [Copernicus Marine / LSCE](https://data.marine.copernicus.eu/product/MULTIOBS_GLO_BGC_CARBON_SURFACE_MYNRT_015_008/description) | 1985 |

Temperature values default to anomalies relative to 1951-1980, except ERA5, which uses 1991-2020. Local Temperature can also show actual monthly means. The NOAA land and ocean series are rebased from their original reference period. Sea ice **extent** measures ice-covered ocean area, while PIOMAS **volume** includes thickness and is model-estimated. CO2 and methane show concentrations, not emissions. Sea level shows change relative to 1993. Ocean pH is a reconstruction; lower values mean greater acidity, and recent estimates are provisional. Units and display scales differ across dataset types, so equal radii or colors do not imply comparable climate effects. See [Data Sources and Methods](docs/data-methods.md) for sources, processing, missing-month handling, and scientific limitations.

## Using the App

The animation starts automatically. Use the controls and timeline at the bottom to pause, step through months, or jump to either end. Select the dataset title in the upper-left corner to switch datasets, or use **Dataset** in Settings. Switch between **Spiral** and **Unwrapped** at the top of Settings. With **View → Auto-Hide Controls**, each group fades in when the pointer approaches it or a control in it receives keyboard focus. On touch screens, tap the canvas to reveal them together.

Select **Global Air Temperature** (ERA5) to switch between **Monthly** and **Daily**. Daily opens at the latest date, uses a thin line without smoothing, and steps one calendar day at a time. The daily playback speed is independent of the monthly speed and also applies to video exports.

In **View**, **3D Tube** switches between a shaded tube and an unlit line. **Line Width** works in both modes. Under **View → Advanced**, **Tube Sides** controls cross-section detail (12 by default) and **Segments per Month** controls curve detail when **Smooth Lines** is on. Higher detail makes close-ups smoother at a higher rendering cost, without adding observations. Manual refresh and file import are under **Data Source**.

**Color By** offers Value (the dataset's default scale), Year (older to newer through violet, blue, cyan, green, yellow, orange, and red), Monthly Anomaly (difference from each calendar month's reference mean), Yearly Anomaly (one color for each year's average available monthly deviation), or Single Color with a color picker. Anomaly colors use 1991-2020 where coverage allows, otherwise a labeled available-record mean. Yearly Anomaly averages however many recorded months are available, even one; partial years are labeled with their month count. The legend follows the selected mode in the viewer and exports; measurement values, reference guides, and geometry stay unchanged.

Press **Enter** to wrap/unwrap, **Space** to play/pause, **comma / period** to step backward/forward one month (pausing playback), or **Home / End** to jump to either end. **S / I** toggle Settings / Info, and **Escape** closes an open panel or stops a camera preview. Typing and focused controls keep their normal keys; playback/layout shortcuts are disabled during preview or recording.

Hold a month button or comma/period to keep stepping. Add **Shift** to step by 12 calendar months, including Shift-clicking or holding either button. If the target month is missing, year steps use the next available observation in the chosen direction; they never invent data.

Choose **Local Temperature** and search for a city, country, or `latitude, longitude`, or press the location icon to use your device's location with permission. Local Temperature initially selects **Yearly Anomaly** coloring; manual local color choices are remembered within the page, separately from the other datasets. Countries use Berkeley Earth BEST-HR where it offers comparable or better coverage, with CRU-CY as the fallback. Where Berkeley Earth is newer but has fewer months, or includes overseas territory, Settings lets you choose; CRU remains the default in those cases. Country names and codes can be searched offline.

For cities and coordinates, **Weather station (NOAA)** is the default when no source preference is saved, with **Local estimate (ERA5-Land)** available as an alternative. Station search recommends a nearby record and offers alternatives with distance, history, and completeness. Selected records are saved on your device. Choose **Anomaly** (the default, relative to each calendar month's 1951-1980 mean) or **Temperature** (monthly means with the seasonal cycle). Changing between these displays reuses saved data and keeps the selected month and view; it is independent of Color By.

Drag to rotate and scroll or use a two-finger pinch to zoom. Enable **Free Camera** under **View → Advanced** to pan with a right-button drag. Press `1` for top, `2` for front, `3` for right, `4` for left, or `5` for back. Double-click or double-tap with one finger to switch between top and front. From other angles or a zoomed or rotated top view, the gesture restores the default top view first. Arrow Up selects top and Arrow Down selects front; Arrow Left/Right rotate by a quarter turn from a side view. Double-right-click moves from top to front, then cycles right, back, left, and front in quarter turns. The camera also snaps into those orientations after a nearby rotational drag.

On mobile, double-tap with two fingers to move from top to front, then cycle right, back, left, and front. Spread three fingers to unwrap the spiral and pinch them together to wrap it again. Tap outside Settings to close it. Some system gestures (including [VoiceOver's two-finger double-tap](https://support.apple.com/en-gb/guide/iphone/iph3e2e2281/ios)) can take precedence; Settings provides **Camera View** under **View → Advanced** and the layout toggle as alternatives.

Under **View**, **Match Heights** uses Global Temperature's Tight Fit height as a reference for the other datasets, without squeezing long records to fit. **Tight Fit** sets one turn's rise to the line width, so turns would just touch on a constant-value spiral. Real data can still create gaps or bring turns closer.

In **Manual** mode, use Shift + scroll or a vertically aligned two-finger pinch in a side view to adjust year spacing. Other pinches still zoom. Double-click or double-tap with one finger to reset manual spacing to Match Heights along with the camera. Tight Fit stays selected when you reset the camera.

The app can be installed as a standalone web app from your mobile browser's **Add to Home Screen** command. After an initial online load, its service worker caches the app and local datasets for offline use.

## Exporting

Open **Export** to download a `.glb` model, a `.svg` 2D spiral, or a video. SVG exports the full history from above, with the current colors, line width, and smoothing, plus a legend and source credit. **Show Annotations** controls its month labels, reference circles, and central year. It uses editable vector paths and text, preserves data gaps, and does not change the viewer's layout, camera, or playback. It is a flat spiral, not a shaded snapshot of the current 3D view. Choose **Color By → Single Color** for one continuous SVG path per uninterrupted record; multicolor exports merge neighboring strokes wherever their rendered colors match.

Video is rendered frame by frame in your browser and downloads automatically. Rendering speed does not affect the 30 fps playback. The **Months per frame** control in **View** sets playback and export speed; the default is seven monthly observations per frame. The Export section shows the planned playback duration. Video export requires a browser with WebCodecs video encoding.

Advanced video settings offer Full HD landscape, portrait, square, current-window, and custom resolutions, plus an optional dataset title and legend. The legend sits at the bottom of portrait videos. You can build a camera path from top, front, and right views of either layout, insert timed pauses, and preview the path before exporting. The browser pauses an export while its tab is hidden and resumes when you return. High resolutions need more GPU and encoding resources; keep the window size unchanged during export.

The default path draws in Spiral Top, pauses for one second, moves to Spiral Front over two seconds, and pauses again. All camera steps remain editable.

## Embedding

Use **Settings → Export → Share** to send a link to the selected dataset in the default viewer. Local Temperature links support published weather stations and country averages, but do not include private coordinates or imported files.

On the hosted app, choose a public dataset and open **Settings → Export → Embed**. Set the size, background, controls, and annotations, then copy the generated iframe. The size sets the maximum width and aspect ratio, so the iframe still shrinks to fit narrower pages. The code updates automatically until you edit it. **Update Code** regenerates it from your settings without erasing your edits if generation fails. The embed uses the current dataset, layout, color mode, and closest camera preset.

Local Temperature embeds support public weather stations and country averages. Load the record first, then generate the embed. The iframe URL uses `dataset=local` with a `station` ID or `country` code and preserves the selected source and anomaly or temperature display. Coordinate-based estimates and imported files aren't shared. [Berkeley Earth data and embeds are for noncommercial use](data/country-temperature/berkeley-earth/ATTRIBUTION.txt).

**Spiral only** is the default. Choose **Full app** to include the dataset picker, Settings, and exports while keeping the same starting view and background. For hand-written URLs, use `embed=full` instead of `embed=1`. Playback controls stay available in Full app mode. Features such as device location and clipboard access depend on the embedding site's permissions and the browser.

```html
<iframe
  src="https://www.climatespiral.com/?embed=1&amp;dataset=temperature&amp;layout=spiral&amp;view=top&amp;play=0"
  title="Global Temperature | Climate Spiral"
  loading="lazy"
  width="640" height="480"
  style="display: block; width: 100%; max-width: 640px; height: auto; aspect-ratio: 640 / 480; border: 0;">
</iframe>
```

The URL can also set `layout=graph` (Unwrapped), `view=front` / `right` / `back` / `left`, and `color=value` / `year` / `seasonal` / `annual` / `single`. Use a six-digit hex value without `#` for `background` or `lineColor`, or set `background=transparent`. Set `controls=0` or `annotations=0` to hide them. By default the embed opens paused with the full spiral drawn; `play=1` starts the animation automatically.

## Running Locally

The app uses HTML, CSS, JavaScript modules, and Three.js, with no build step. Serve the repository over HTTP, for example with `python -m http.server 8000`, then open `http://127.0.0.1:8000/`. The first load needs network access for CDN assets.

For dataset processing and source citations, read [Data Sources and Methods](docs/data-methods.md). For tests, data updates, video automation, and contributor setup, read [Maintenance](docs/maintenance.md).

The project builds on the Climate Spiral concept introduced by [Ed Hawkins](https://en.wikipedia.org/wiki/Climate_spiral) in 2016; see also [NASA's visualization](https://svs.gsfc.nasa.gov/5190/). The code is licensed under the [MIT License](LICENSE). The [Berkeley Earth country files](data/country-temperature/berkeley-earth/ATTRIBUTION.txt) are separately licensed under CC BY-NC 4.0.
