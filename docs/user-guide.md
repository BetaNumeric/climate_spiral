# User Guide

[Open Climate Spiral](https://www.climatespiral.com/) · [Data Sources and Methods](data-methods.md)

## Viewer

Click the dataset title to switch records, or use **Dataset** in Settings. The timeline controls pause, step through observations, and jump to either end. **Global Air Temperature** (ERA5) has Monthly and Daily modes; Daily opens at the latest observation and has a separate playback speed.

| Action | Control |
| --- | --- |
| Play or pause | `Space` |
| Previous or next observation | `,` / `.` or the month buttons; hold to repeat |
| Step by a year in monthly data | `Shift` with `,` / `.` or a month button; gaps skip to an available observation |
| First or last observation | `Home` / `End` |
| Spiral or Unwrapped | `Enter`, the layout switch in Settings, or spread/pinch three fingers |
| Top, front, right, left, back | `1`, `2`, `3`, `4`, `5` |
| Navigate camera presets | Up / Down for top / front; Left / Right to turn a quarter turn from a side view |
| Settings or Info | `S` / `I`; `Esc` closes the panel or stops a camera preview |

Drag to rotate and scroll or pinch with two fingers to zoom. Double-click or double-tap with one finger to toggle top and front; from other angles or a zoomed or rotated top view, it first resets to the default top view. Double-right-click or double-tap with two fingers to move from top to front, then cycle the side views. The camera snaps to nearby preset angles. On mobile, tap outside Settings to close it. When a system gesture takes precedence, use the layout switch or **View → Advanced → Camera View** instead.

**View → Advanced → Interface → Auto-Hide Controls** fades each control group in when the pointer or keyboard focus approaches; tap the canvas to reveal the controls on touch screens. To install the app, use your browser's **Add to Home Screen** command. The viewer and bundled data can work offline after an initial online load.

## View Settings

- **Color By** changes the palette, not the geometry or the measured values. Choose Value, Year, Single Color, or [Monthly or Yearly Anomaly](data-methods.md#anomaly-coloring).
- **Playback speed** shows how many months (or days for daily data) advance per frame.
- **Annotations in Front** draws the guides and labels over the spiral in the viewer and in video exports. The option only appears when **Show Annotations** is on. Top-view rings and their value labels have thin black outlines; the rings leave a gap around each value. Straight guides and their labels have no outlines. The annotations still fade as you rotate the view.
- **3D Tube** switches between a shaded tube and an unlit line. **Line Width** applies to both. Under **Advanced**, Tube Sides and Segments per Month adjust rendering detail, not the number of observations. **Free Camera** enables right-drag to pan.
- For the NASA GISTEMP global series, **View → Advanced → Temperature Baseline** can show anomalies relative to an estimated 1850–1900 baseline instead of 1951–1980. It adds [NASA's 0.19 °C adjustment](https://data.giss.nasa.gov/gistemp/faq/) without changing the trend or the source file.
- **Match Heights** uses Global Temperature as the height reference without compressing long records. **Tight Fit** sets each turn's rise to one line width. In a side view, use Shift + scroll or a vertically aligned two-finger pinch to adjust spacing temporarily. Double-click or double-tap restores the preset the gesture replaced. If you selected **Manual** directly, the reset returns to Match Heights.
- **Data Source** contains manual refresh and file import.

## Local Temperature

Search for a city, country, or `latitude, longitude`, or tap the location icon to use your device's position. For a city or coordinates, **Weather station (NOAA)** is the default; **Local estimate (ERA5-Land)** is an alternative. Country searches load an area average, not a point at the center. See the [local data methods](data-methods.md#local-temperature) for source selection and coverage.

**Anomaly** shows differences from the calendar month baseline; **Temperature** shows actual monthly means, including the seasonal cycle. This is separate from **Color By**, which initially uses Yearly Anomaly for Local Temperature. Selected local records are saved on your device.

## Exporting

- **GLB** exports a 3D model. **2D Spiral** exports a full-history top-down spiral with a legend and source credit. Open **2D spiral settings** to choose editable **SVG**, **PNG**, or **JPG**. PNG and JPG have a selectable square size. SVG and PNG support a transparent background; JPG uses black. **Show Annotations** controls the guides and labels. Choose **Single Color** for one SVG path per uninterrupted stretch of data.
- **Export video** stays available with **Video settings** collapsed. The estimate beside **Video** uses the playback speed in **View** and includes any camera moves and pauses. Video renders frame by frame at 30 fps and downloads automatically, pausing if the tab is hidden. Video export requires a browser with WebCodecs video encoding.
- Under **Video settings**, you can set the resolution, add a title and legend, and edit the camera path with timed pauses. Use **Preview** beside **Camera path** to check it before exporting. In portrait, the legend has no panel and the scene stops at the top of the color bar. The default path draws in Spiral Top and moves to Spiral Front.

## Sharing and Embedding

Under **Settings → Export**, **Share** opens the default viewer with the selected dataset. **Embed** generates a responsive iframe with the selected dataset, layout, color mode, and closest camera preset. Choose **Spiral only** or **Full app**, then set the size, background, controls, and annotations. The code updates until edited; **Update Code** regenerates it from your settings.

Share and embed links support public weather stations and country averages, but not coordinate-based estimates or imported files. Embeds can preserve the local temperature display mode. See the [noncommercial license for Berkeley Earth data](../data/country-temperature/berkeley-earth/ATTRIBUTION.txt).

```html
<iframe
  src="https://www.climatespiral.com/?embed=1&amp;dataset=temperature&amp;layout=spiral&amp;view=top&amp;play=0"
  title="Global Temperature | Climate Spiral"
  loading="lazy"
  width="640" height="480"
  style="display: block; width: 100%; max-width: 640px; height: auto; aspect-ratio: 640 / 480; border: 0;">
</iframe>
```

Use `embed=full` for the full app. Other options include `layout=graph`, `view=front` / `right` / `back` / `left`, and `color=value` / `year` / `seasonal` / `annual` / `single`. Set `background` or `lineColor` to a six-digit hex value without `#`, or use `background=transparent`. Use `controls=0` to hide compact embed controls and `annotations=0` to hide guides. Embeds open paused with the full record drawn unless `play=1`. For local embeds, use `dataset=local` with a `station` ID or a `country` code. Features such as device location and clipboard access depend on the embedding site's permissions.
