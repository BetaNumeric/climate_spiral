const CACHE_PREFIX = "climate-spiral-";
const CACHE_NAME = `${CACHE_PREFIX}v125`;
const REMOTE_CACHE_ORIGINS = new Set(["https://cdn.jsdelivr.net"]);
const DATA_ASSETS = [
  "./data/GLB.Ts+dSST.txt",
  "./data/NH.Ts+dSST.txt",
  "./data/SH.Ts+dSST.txt",
  "./data/era5-temperature.json",
  "./data/co2_mm_mlo.txt",
  "./data/ch4_mm_gl.txt",
  "./data/global-sea-level.json",
  "./data/ocean-ph.json",
  "./data/ocean-temperature.json",
  "./data/land-temperature.json",
  "./data/sea-ice-north.json",
  "./data/sea-ice-south.json",
  "./data/piomas-monthly.txt",
];

const CORE_ASSETS = [
  "./index.html",
  "./styles.css",
  "./co2-data.mjs",
  "./dataset-display.mjs",
  "./datasets.mjs",
  "./dataset-loader.mjs",
  "./dataset-picker.mjs",
  "./embed-config.mjs",
  "./auto-hide-controls.mjs",
  "./gistemp-data.mjs",
  "./era5-data.mjs",
  "./camera-controller.mjs",
  "./keyboard-shortcuts.mjs",
  "./timeline-controls.mjs",
  "./video-controller.mjs",
  "./temperature-data.mjs",
  "./local-temperature-data.mjs",
  "./local-temperature-ui.mjs",
  "./station-temperature-data.mjs",
  "./country-temperature-data.mjs",
  "./spiral-layout.mjs",
  "./spiral-geometry.mjs",
  "./spiral-line.mjs",
  "./spiral-colors.mjs",
  "./video-export.mjs",
  "./model-export.mjs",
  "./svg-export.mjs",
  "./methane-data.mjs",
  "./sea-level-data.mjs",
  "./ocean-ph-data.mjs",
  "./sea-ice-data.mjs",
  "./sea-ice-volume-data.mjs",
  "./vendor/d3-dsv/dsv.mjs",
  "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
  "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js",
  "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/exporters/GLTFExporter.js",
  "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/TextureUtils.js",
  "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/lines/LineSegments2.js",
  "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/lines/LineSegmentsGeometry.js",
  "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/lines/LineMaterial.js",
];

const OPTIONAL_ASSETS = [
  "./manifest.json",
  "./video-encoder.mjs",
  "./vendor/mediabunny/mediabunny.min.mjs",
  "./data/country-temperature/catalog.json",
  "./data/country-temperature/berkeley-earth/catalog.json",
  ...DATA_ASSETS,
  "./icons/icon_32.png",
  "./icons/icon_192.png",
  "./icons/icon_512.png",
  "./icons/settings.png",
  "./icons/info.png",
  "./icons/locate-fixed.svg",
];

const toAbsoluteUrl = (path) => new URL(path, self.location).toString();
const APP_ROOT = new URL('./', self.location);
const APP_SHELL = new URL('./index.html', self.location);
const DATA_ASSET_URLS = new Set([...DATA_ASSETS, './data/era5-daily.json'].map(toAbsoluteUrl));
const STATION_ASSET_PATH = new URL('./data/weather-stations/', self.location).pathname;
const COUNTRY_ASSET_PATH = new URL('./data/country-temperature/', self.location).pathname;

const freshRequest = (path) => new Request(toAbsoluteUrl(path), { cache: "no-store" });

function shouldCache(url, response) {
  if (!response || !response.ok) return false;
  if (url.origin === self.location.origin) return true;
  return REMOTE_CACHE_ORIGINS.has(url.origin);
}

async function networkFirst(request, cache) {
  try {
    const response = await fetch(new Request(request, { cache: "no-store" }));
    if (request.mode !== "navigate" && (response.status >= 500 || response.status === 408 || response.status === 429)) {
      return (await cache.match(request)) ?? response;
    }
    if (shouldCache(new URL(request.url), response)) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;

    if (request.mode === "navigate") {
      const appShell = await cache.match(APP_SHELL.href);
      if (appShell) return appShell;
    }

    throw error;
  }
}

async function cacheFirst(request, cache) {
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (shouldCache(new URL(request.url), response)) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // Do not replace a working app shell with a partially downloaded one.
      await cache.addAll(CORE_ASSETS.map(freshRequest));
      await Promise.allSettled(OPTIONAL_ASSETS.map(path => cache.add(freshRequest(path))));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheKeys = await caches.keys();
      await Promise.all(
        cacheKeys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  if (requestUrl.protocol !== "http:" && requestUrl.protocol !== "https:") return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      if (request.mode === "navigate" && requestUrl.origin === APP_ROOT.origin
          && (requestUrl.pathname === APP_ROOT.pathname || requestUrl.pathname === APP_SHELL.pathname)) {
        // Keep the HTML and modules from the same installed version.
        const appShell = await cache.match(APP_SHELL.href);
        if (appShell) return appShell;
      }
      if (request.mode === "navigate" || DATA_ASSET_URLS.has(requestUrl.toString())
          || (requestUrl.origin === self.location.origin && (requestUrl.pathname.startsWith(STATION_ASSET_PATH)
              || requestUrl.pathname.startsWith(COUNTRY_ASSET_PATH)))) {
        return networkFirst(request, cache);
      }

      return cacheFirst(request, cache);
    })()
  );
});
