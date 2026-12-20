# Maintenance

## Local Development

Serve the project with `python -m http.server 8000 --bind 127.0.0.1` and open [the local app](http://127.0.0.1:8000/). There is no build step. The app serves its renderer and font locally. A loading indicator stays visible until the first spiral frame; if the default viewer cannot start or load its data, it can show `social-preview.jpg` instead.

- `index.html` holds the markup and coordinates the scene. `styles.css` handles layout. `camera-controller.mjs`, `keyboard-shortcuts.mjs`, and `timeline-controls.mjs` handle interaction. Playback is saved by observation date and fractional progress to the next observation, not by mesh index.
- `datasets.mjs` registers datasets, sources, parsers and capabilities. `dataset-loader.mjs` cancels superseded requests and validates input before replacing a loaded record. Same-dataset failures keep the previous record. Sea ice CSVs use the vendored [d3-dsv parser](../vendor/d3-dsv/README.md).
- `dataset-display.mjs` defines units, display scales, legend stops and reference values. `spiral-colors.mjs` computes color modes from source observations, excluding provisional and interpolated points from the monthly and annual averages. The viewer, SVG and video use the same marker and coverage logic.
- `spiral-geometry.mjs` builds the curve, joins, gaps and layout morph. `spiral-line.mjs` renders wide lines in world units. Sync the line buffers before the first render after a settings change.
- `service-worker.js` installs the HTML and required modules together. **Bump the cache version when changing app files** and add new static imports to `CORE_ASSETS`. Data requests use the network first, with cached fallback offline and for HTTP 408, 429 and server errors.
- `vendor/three/` contains the pinned Three.js release and its required add-ons. After updating the npm pin, run `node scripts/vendor-three.mjs` to refresh these files. The script rewrites the add-on imports so browsers can load them without a CDN or import map.
- `vendor/inter/` contains [Inter v4.1](https://github.com/rsms/inter/tree/v4.1/docs/font-files) and its SIL Open Font License. If the font cannot load, the app uses system fonts.

## Testing

Use Node.js 24 and Python 3.12 to match [the test workflow](../.github/workflows/test.yml). It runs the JavaScript and Python suites plus the desktop and mobile embed checks on code pull requests and on demand. It does not publish changes.

```sh
npm ci
npm test
python -m pip install -r scripts/requirements-ocean-ph.txt
python -m unittest discover -s tests -p 'test_*.py'
```

For browser checks, run the local server and install Chrome. Run a script with `node scripts/check-embed.cjs`, for example. Screenshots and sample outputs go to the system temporary directory.

| Area | Scripts under `scripts/` |
| --- | --- |
| Embeds, data loading and selection | `check-embed.cjs`, `check-data-loading.cjs`, `check-dataset-picker.cjs` |
| Framing, labels and layouts | `check-dataset-framing.cjs`, `check-month-labels.cjs`, `check-year-labels.cjs`, `check-spiral-layout.cjs` |
| Geometry, settings and colors | `check-tube-continuity.cjs`, `check-line-settings.cjs`, `check-setting-state.cjs`, `check-spiral-colors.cjs` |
| Gestures, keys and camera resets | `check-mobile-gestures.cjs`, `check-keyboard-shortcuts.cjs`, `check-camera-interruption.cjs` |
| Local temperatures | `check-local-temperature.cjs`, `check-local-temperature-display.cjs`, `check-local-defaults.cjs` |
| ERA5 and ocean pH | `check-era5.cjs`, `check-ocean-ph.cjs` |
| Exports and rendering | `check-svg-export.cjs`, `check-video-export.cjs`, `check-video-scale.cjs`, `check-readme-camera-paths.mjs`, `check-render-performance.cjs` |

`npm run test:geometry` runs the geometry unit tests. `npm run check:geometry` runs the browser continuity checks. Use `node scripts/check-month-labels.cjs --camera-only` for focused camera checks. Test system gesture conflicts on a real phone.

## Framing

The shared `CONFIG.sceneScale` setting in [`index.html`](../index.html) controls the default framing in the viewer and the base framing of video camera paths. Its default is `1.28`; larger values make the visualization larger within the frame. In narrow viewports, the wrapped view also keeps enough width for the spiral and its year labels, independent of the timeline height.

**Fit Top View** is on by default and fits the orthographic spiral and month labels independently of the year stack. It blends that framing into the standard side-view framing based on camera tilt. Orthographic video paths fit the unwrapped graph to its projected width and height at each camera angle, with additional room for the opening arc only during the morph. Videos fit to the scene area left by the legend. Current-view exports fit an unwrapped graph at default zoom and preserve manual zoom and pan.

**Match Heights** is the default year-spacing mode. Global Temperature uses its own Tight Fit height at the current line width; other datasets target that height. The reference follows the Global Temperature record's calendar span, so a newly added year updates the target. A direct link to another dataset uses the bundled Global Temperature record as its reference. Spacing includes gaps in each record. Short records use the slider's maximum spacing when needed. For other records that outgrow the target at one line width per year, clearance increases gradually up to 5% of the line width, and the viewer and video framing make room for the taller stack. **Tight Fit** uses exactly one rendered line width per year, which approximates touching turns for constant values without adjusting the data. A side-view spacing gesture temporarily switches either preset to **Manual**, and a canvas double-click or double-tap restores the preset during the camera reset. Manually selecting **Manual** uses the last manually chosen spacing (0.24 initially) and resets to Match Heights.

## Data Updates

### Data Workflows

The updaters commit snapshots to the repository. A push using `GITHUB_TOKEN` [does not trigger a branch-based Pages build](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site#troubleshooting-publishing-from-a-branch). Check deployment separately when the live site lags behind the repository.

The [Update climate data](../.github/workflows/update-climate-data.yml) workflow checks eight bundled datasets daily at 07:24 UTC and can be started manually. Each updater validates its own snapshots. If a source fails, its previous snapshot is retained; changed snapshots from other sources can still publish after the tests pass. The run reports a failure afterward so the failed source stays visible.

[Update GISTEMP](../.github/workflows/update-gistemp.yml) checks the global and hemisphere tables daily at 17:21 UTC and on manual runs. Extra hourly checks from 13:19 through 16:19 UTC consult [NASA's release schedule](https://data.giss.nasa.gov/gistemp/release_dates.html) and fetch tables from ten minutes to two hours after release, or if the schedule cannot be read. Each table must match its region and retain all previously published months.

Local Temperature's reanalysis source is fetched on demand in the browser, separately from these workflows. `local-temperature-data.mjs` handles geocoding, daily-to-monthly aggregation, baseline validation, and incremental updates; `local-temperature-ui.mjs` handles search, source, station/country selection, and cancellation. IndexedDB (`climate-spiral-local`, store `locations`) holds reanalysis snapshots, station/country catalogs and selected records, and location/source preferences. Completed reanalysis download batches survive cancellation or API limits. If persistent storage is unavailable, a session cache is used instead. Clearing site storage removes saved locations. Exact country names and codes are resolved from the bundled catalog; other queries use Open-Meteo's geocoding API.

Local parsers return anomalies or actual monthly means through the same geometry field, `anomalies`. Both require complete 1951-1980 coverage. Switching the display reparses the current snapshot without another download.

The point-source preference survives country selection. Local Temperature defaults to NOAA stations and Yearly Anomaly coloring. Local and non-local color preferences are independent and last for the current page session.

The search field's location button makes a one-shot device location request only when pressed, never on startup or reload. It requires browser permission and a secure context (HTTPS or localhost). Returned coordinates use the selected point source: they are sent to Open-Meteo for reanalysis, or used locally to choose a nearby station from the NOAA catalog. No reverse-geocoding request or continuous tracking is needed. The resulting location and data use the same cache as searched points. Cancellation, manual search, source changes, and dataset switches ignore late location responses. The button uses Lucide's ISC-licensed `locate-fixed` icon, with the notice retained in the SVG.

The Mauna Loa CO2 updater checks for a continuous monthly series starting in March 1958 and rejects older snapshots. The land and ocean updaters request individual months through the current UTC year and validate the baseline and source metadata. The sea ice extent updater downloads twelve calendar-month files per hemisphere and validates both bundles before replacing either. The Arctic volume updater checks PIOMAS's complete monthly history since January 1979 and excludes unavailable-month placeholders. The methane updater validates global CH4 metadata and the complete series since July 1983. The sea-level updater discovers the latest paired seasonal-signals-retained release and checks its data before replacing the snapshot. Invalid formats, missing links, incomplete reference periods, lost observations, or older endpoints stop the relevant updater without replacing its local file.

To run an updater locally:

| Dataset | Command |
| --- | --- |
| GISTEMP (global and hemispheres) | Download a [NASA monthly TXT table](https://data.giss.nasa.gov/gistemp/data_v4.html), then run `node scripts/update-gistemp-data.mjs <downloaded-file> [GLB\|NH\|SH]`. Omit the region for the global table. |
| Mauna Loa CO2 | `node scripts/update-co2-data.mjs` |
| Ocean temperature | `node scripts/update-ocean-data.mjs` |
| Land temperature | `node scripts/update-land-data.mjs` |
| Arctic and Antarctic sea ice extent | `node scripts/update-sea-ice-data.mjs` |
| Arctic sea ice volume | `node scripts/update-sea-ice-volume-data.mjs` |
| Global methane | `node scripts/update-methane-data.mjs` |
| Global sea level | `node scripts/update-sea-level-data.mjs` |
| Ocean surface pH | `python scripts/update_ocean_ph_data.py` (install `scripts/requirements-ocean-ph.txt` first) |

### ERA5 Updates

[Update ERA5 temperature](../.github/workflows/update-era5-data.yml) checks Climate Pulse daily at 08:21 UTC and supports **Run workflow**. `node scripts/update-era5-data.mjs` runs the same update locally without credentials. It validates both public CSVs and writes the monthly snapshot plus a separate `era5-daily.json` snapshot. The daily file is loaded only in Daily mode and cached on demand. Revisions are included; a failed, malformed, or truncated update leaves the last good snapshots intact. The workflow commits only changed snapshots, and the app's **Fetch Latest** refreshes the active same-origin snapshot.

### Ocean pH Updates

[Update ocean surface pH](../.github/workflows/update-ocean-ph.yml) runs monthly on the 23rd at 08:41 UTC and on demand. The updater discovers public Copernicus Zarr stores through the STAC catalogue; no account or secrets are required.

For local processing, use Python 3.12 or later, preferably in a virtual environment, then run `python -m pip install -r scripts/requirements-ocean-ph.txt`. The first reduction downloads one global pH field per available month; later runs check monthly HTTP ETags and reuse matching means. No raw grid cache needs to be committed. Unchanged runs leave the file untouched. Revisions, new source versions/grids, and months promoted from provisional to reprocessed trigger fresh reduction. A failure leaves the existing JSON intact. Public service URLs are discovered, not tied to a particular storage bucket/version; changes to the expected native grid/chunk layout require explicit review.

Run `python -m unittest discover -s tests -p 'test_ocean_ph_data.py'` for area weighting, missing-cell handling, monthly joins, incremental reuse/revisions, and failed-update protection. `npm test` covers browser parsing, decimal reference labels, and same-origin snapshot refreshes. `node scripts/check-ocean-ph.cjs` checks real desktop/mobile rendering, both layouts and line modes, legend attribution, and video export. The JSON records source provenance and per-month valid area; see [Data Sources and Methods](data-methods.md#ocean-surface-ph) for interpretation and coverage limitations.

## Weather Station Updates

The [Update weather stations](../.github/workflows/update-weather-stations.yml) workflow runs on the 8th of each month at 06:41 UTC and supports **Run workflow**. It uses the repository's existing Actions permissions; no extra token or secret is needed. The separate schedule limits bulk processing and repository changes. README video rotation does not use Local Temperature.

Run `node scripts/update-station-data.mjs` to download NOAA's GHCN-Monthly v4 QCF archive, validate it, and generate `data/weather-stations/catalog.json` plus one JSON file per eligible station. Node.js 20+ and the system `tar` command are required. `node scripts/update-station-data.mjs --archive .cache/ghcn/source.tar.gz` reprocesses an already downloaded archive. The temporary source archive is removed after processing; `.cache/ghcn/` is ignored by Git for optional local copies.

Only stations with a complete 1951-1980 monthly baseline are published. Original source rows, flags, station metadata, and the release identifier remain in each record. All input is validated before any output is replaced. Older releases, unexpectedly small archives, a regressing latest month, and losses of more than 10% of eligible stations or observations stop publication; smaller coverage changes can result from NOAA quality-control revisions. Station files are written atomically and the catalog is published last. Files no longer listed in the catalog are retained for cached clients but are not offered in new searches.

The catalog stores a SHA-256 hash for each station file. The browser checks it before displaying newly fetched records, preventing mixed releases during deployment. `.gitattributes` keeps generated station files at LF line endings so those hashes remain valid on Windows. The service worker uses network-first requests for the catalog and station files; only requested files are cached, not the entire station archive. IndexedDB restores saved records when offline. The test suite verifies every bundled station file against its hash, baseline, and catalog coverage.

## Country Temperature Updates

The [Update country temperatures](../.github/workflows/update-country-temperature.yml) workflow checks CRU-CY on the 12th of each month at 07:17 UTC and supports **Run workflow**. CRU releases normally arrive annually; unchanged release/run identifiers reuse local tables, so monthly checks do not download the whole archive repeatedly. No token, account, or secret is required beyond the existing Actions write permission.

Run `node scripts/update-country-data.mjs` to discover the latest release on CRU's overview page and generate `data/country-temperature/catalog.json` plus one record per supported country/territory. Explicit filename aliases map provider names to ISO country codes; ambiguous partial-island groups are excluded. Original text, release, and source run are retained. The updater validates all inputs before publication and rejects older releases, missing countries, lost observations, or changed region names. When CRU changes its format or region definitions, review the provider documentation and mapping before accepting the change. It does not silently change geographic scope.

Country files are written atomically and the hash catalog is published last. `.gitattributes` enforces LF for exact hashes on Windows. The small catalog is cached with the app; individual records are cached only when requested. Browser refreshes use network-first requests and IndexedDB, with a daily catalog check and a forced check through **Fetch Latest**. `country-temperature-data.mjs` handles raw table validation, monthly anomalies, country search, and hash verification. Unified search prioritizes exact country names/codes and merges other country matches with geocoded cities, deduplicating country results and excluding unsupported country points. IndexedDB's `local-source` records the active mode; `local-point-source` separately retains the city's reanalysis/station preference. Older saved country points are redirected to country averages on activation. The tests verify every bundled country record. `node scripts/check-local-temperature.cjs` also checks automatic country selection, both layouts, exports' legend attribution, saved selections, integrity errors, and mobile layout.

**Berkeley Earth.** Run `node scripts/prepare-berkeley-countries.mjs "path/to/monthly"` against a release's folder of BEST-HR `*-TAVG-monthly.txt` country tables. It updates `data/country-temperature/berkeley-earth/` and writes the comparison of matching calendar months to `.cache/berkeley-earth/comparison.json`. It rejects partial or older releases and reduced or changed coverage before writing the bundle. This is a reviewed import, not part of the automatic CRU workflow: Berkeley Earth describes bulk access as available by request. **Fetch Latest** in the app checks the published snapshots, not the upstream provider.

Open the regular local app to test the selection rules, or use `?countrySource=cru` to compare against CRU alone. Both catalogs are cached with the app, but country records are only loaded when needed. New Berkeley Earth embeds include `countrySource=berkeley-earth`; older country embeds without that parameter keep using CRU. See the [data notice](../data/country-temperature/berkeley-earth/ATTRIBUTION.txt) for attribution and noncommercial licensing.

Inactive datasets are retained under [archive](../archive/README.md), with their data, processing code, optional tests, and restoration notes. They are excluded from the app, offline cache, and scheduled workflows.

## README Videos

The [Refresh README videos](../.github/workflows/refresh-readme-videos.yml) workflow runs monthly on the 22nd at 08:37 UTC and can be started manually. It renders Global Temperature and one randomly chosen other bundled dataset, excluding the prior secondary choice. Local Temperature is not included. It uses checked-in data and Full HD landscape with the default speed and legend. Both videos begin at Spiral Top. One follows Spiral Front → Unwrapped Right → Unwrapped Top; the other follows Unwrapped Top → Unwrapped Front → Unwrapped Right. The two paths randomly swap slots on each refresh. Movements take two seconds, with one-second pauses after drawing, between views, and at the end (in addition to the standard final half-second hold). Videos are attached to a dedicated GitHub issue, keeping large binaries out of the repository. The workflow validates the uploads, updates the two README links, and skips a scheduled run when the month's videos have already been published.

The same run updates `social-preview.jpg` and the small preview embedded in `index.html` from the first pause of the completed Global Temperature spiral. When the embedded image changes, the workflow refreshes the service worker cache revision too. The Open Graph tags use the public GitHub file URL; social platforms may cache earlier previews. To regenerate both images locally without publishing videos, run `node scripts/render-readme-videos.mjs --preview-only` with the app served on port 8765 (or set `README_VIDEO_BASE_URL` to your preview server).

`scripts/configure-readme-video.mjs` applies the paths through the same editable controls as manual exports. `video-export.mjs` defines the shared default movement/pause durations and the viewer's initial Top → pause → Front → pause path. `scripts/readme-video.mjs` chooses the two README paths; their selections are included in `readme-videos/selection.json`. FFmpeg keeps 1920 × 1080 at 30 fps and adjusts its capped bitrate for longer paths, targeting at most 7.5 MiB before container overhead, below the existing 9 MiB upload guard.

Keep each upload below GitHub's [10 MB free-plan attachment limit](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/attaching-files). Standard GitHub-hosted runners are [free for this public repository](https://docs.github.com/en/billing/concepts/product-billing/github-actions). The workflow does not use AI tokens.

One-time setup: enable Issues for the repository. Create a [fine-grained personal access token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) restricted to this repository with **Contents: Read and write** and **Issues: Read and write**. Add it as an [Actions repository secret](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) named `README_VIDEO_TOKEN`. The workflow uses it to upload video attachments and push the update so it can trigger a branch-based Pages build. The "Allow GitHub Actions to create and approve pull requests" setting is unnecessary. Run the workflow once manually after setup, and renew the secret if the token expires.

The video updater relies on the exact `README_VIDEO_TOP_*`, `README_VIDEO_BOTTOM_*`, `README_VIDEO_DATASET`, and `README_VIDEO_UPDATED` markers in the README. Keep each marker once when editing or moving the example videos. The metadata and replacement logic live in [`scripts/readme-video.mjs`](../scripts/readme-video.mjs).

## Model and SVG Export

`model-export.mjs` and its Three.js GLTF add-ons load on the first model export, so the first export needs a connection unless they are already cached. The export uses the full current layout and base colors. The cloned geometry excludes playback state, and the model retains provisional endpoint and Berkeley attribution metadata. Tubes use separate wall and cap materials. Thin lines export as glTF line segments whose width depends on the viewer.

`svg-export.mjs` creates an editable top-down spiral using sampled coordinates, base colors and the final observation's legend. Contiguous strokes of the same color merge, but missing observations remain gaps. Text and source metadata are escaped with XML DOM APIs.

## Viewer Rendering

The viewer requests frames for scene changes, active playback, camera motion, layout transitions, and video sessions. A paused, settled view does not schedule another frame. Playback marks only the old and new highlight ranges for GPU color uploads in both tube and wide-line mode; changing the palette still uploads the full colors. `node scripts/check-render-performance.cjs` checks actual WebGL upload sizes, idle behavior, and preview/export wakeups in desktop and mobile Chrome.

## Video Export Implementation

The browser renders every planned frame locally and sends it to [Mediabunny](https://mediabunny.dev/) and WebCodecs with timestamp `n / 30` and duration `1 / 30`. Encoding uses quality mode and the renderer waits for encoder capacity before submitting another frame. The exporter checks the final frame count before downloading; rendering speed and pauses do not change playback timing. The encoder requests a keyframe about every 0.5 seconds. H.264 is written to an indexed MP4, with VP9 or VP8 in WebM as alternatives depending on codec support at the chosen resolution. The target bitrate scales with resolution. Export requires a browser with WebCodecs video encoding on HTTPS or localhost.
