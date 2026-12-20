# Climate Spiral

Explore climate records in an interactive 3D spiral. Each turn is a year; radius and the default colors show the plotted value. Switch to **Unwrapped** to compare months across years.

[Open the live app](https://www.climatespiral.com/)

## Examples

### Global Temperature

<!-- README_VIDEO_TOP_START -->
https://github.com/user-attachments/assets/2059111e-766e-4389-a55f-323cd2d4030b
<!-- README_VIDEO_TOP_END -->
<!-- README_VIDEO_UPDATED: 2026-12 -->

<!-- README_VIDEO_BOTTOM_START -->
<!-- README_VIDEO_DATASET: oceanph -->
**Ocean Surface pH**

https://github.com/user-attachments/assets/49a4c518-bc5f-4a68-8d4f-06ef0c26f78e
<!-- README_VIDEO_BOTTOM_END -->

## Quick Start

- Click the dataset title to switch between temperature, sea ice, greenhouse gases, sea level, and ocean pH. Pick **Local Temperature** to look up a city, weather station, or country.
- Drag to rotate, scroll or pinch to zoom, and use the timeline to explore the record.
- Open **Settings → Export** to share a dataset, embed the viewer, or export a video, SVG, or 3D model.

## Documentation

- [User Guide](docs/user-guide.md): controls, keyboard shortcuts, local temperature, exports, and embeds.
- [Data Sources and Methods](docs/data-methods.md): dataset coverage, baselines, processing, and citations.
- [Maintenance](docs/maintenance.md): local development, tests, and automated updates.

## Running Locally

No build step. Run `python -m http.server 8000 --bind 127.0.0.1` and open [the local app](http://127.0.0.1:8000/).

Inspired by [Ed Hawkins's Climate Spiral](https://en.wikipedia.org/wiki/Climate_spiral) and [NASA's visualization](https://svs.gsfc.nasa.gov/5190/). Code is [MIT licensed](LICENSE). [Berkeley Earth country data](data/country-temperature/berkeley-earth/ATTRIBUTION.txt) is licensed separately under CC BY-NC 4.0.
