const assert = require('node:assert/strict');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');

const output = join(tmpdir(), 'climate-local-temperature');
const germany = JSON.parse(readFileSync(join(__dirname, '../data/country-temperature/berkeley-earth/catalog.json'), 'utf8'))
  .countries.find(country => country.code === 'DE');
mkdirSync(output, { recursive: true });
const hooks = `
window.localTest = {
  ready: () => Boolean(spiralMesh && monthLabelsGroup?.children.length === 12),
  snapshot: () => JSON.stringify(localSnapshot),
  frame(graph = false) {
    if (isAnimating) toggleAnimation();
    layoutTransition = null; cameraController.cancelAnimation();
    layoutMix = graph ? 1 : 0;
    applyLayout();
    setPlaybackPosition(totalIndices);
    controls.enableDamping = false;
    activeCamera.zoom = 1;
    activeCamera.position.copy(controls.target).add(new THREE.Vector3(0, 120, 0.0001));
    activeCamera.updateProjectionMatrix();
    controls.update();
  },
  state() {
    renderer.render(scene, activeCamera);
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 240;
    const context = canvas.getContext('2d');
    context.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let litPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) litPixels++;
    }
    return { dataset: currentDatasetKey, mesh: spiralMesh?.uuid, index: animationIndex,
      finite: spiralMesh?.geometry.attributes.position.array.every(Number.isFinite), litPixels,
      monthRadius: monthLabelsGroup && Math.hypot(monthLabelsGroup.children[0].position.x, monthLabelsGroup.children[0].position.z),
      outerRadius: getSpiralRadius(getOuterRingValue(currentMaxAnomaly)),
      minRadius: currentDatasetKey === 'local' ? getSpiralRadius(-localRange.extent) : null,
      location: localSnapshot?.location.name, stationId: localSnapshot?.station?.id, countryCode: localSnapshot?.country?.code, months: timelineStops.length,
      labels: Array.from(document.querySelectorAll('.legend-labels span'), label => label.textContent),
      overflow: document.documentElement.scrollWidth > innerWidth ||
        document.getElementById('settingsPanel').scrollWidth > document.getElementById('settingsPanel').clientWidth,
    };
  },
  legend() {
    const canvas = document.createElement('canvas');
    canvas.width = 1920; canvas.height = 1080;
    const context = canvas.getContext('2d');
    context.fillRect(0, 0, canvas.width, canvas.height);
    const text = [];
    const fillText = context.fillText.bind(context);
    context.fillText = (...args) => { text.push(args[0]); fillText(...args); };
    videoController.drawLegend({ context, canvas, layout: { legend: { x: 40, y: 350, width: 660, height: 220 } } });
    return { image: canvas.toDataURL(), text };
  },
};
`;

function weather(url) {
  const start = Date.parse(url.searchParams.get('start_date'));
  const end = Date.parse(url.searchParams.get('end_date'));
  const time = [], temperature = [];
  for (let day = start; day <= end; day += 86400000) {
    const date = new Date(day), year = date.getUTCFullYear(), month = date.getUTCMonth();
    time.push(date.toISOString().slice(0, 10));
    temperature.push(8 + month + (year - 1950) * 0.04 + Math.sin(year * 7 + month) * 4);
  }
  return { latitude: Number(url.searchParams.get('latitude')), longitude: Number(url.searchParams.get('longitude')),
    elevation: 38, timezone: 'Europe/Berlin',
    daily_units: { time: 'iso8601', temperature_2m_mean: '\u00b0C' },
    daily: { time, temperature_2m_mean: temperature } };
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const [name, viewport] of Object.entries({ desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 } })) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block', isMobile: name === 'mobile', hasTouch: name === 'mobile' });
      await context.addInitScript(() => {
        const nativeLocate = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
        window.deviceLocationTest = { calls: 0, mode: 'native', pending: [], complete() {
          this.pending.shift().success({ coords: { latitude: 45, longitude: 5 } });
        } };
        Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
          getCurrentPosition(success, error, options) {
            const state = window.deviceLocationTest;
            state.calls++;
            if (state.mode === 'pending') state.pending.push({ success, error });
            else if (typeof state.mode === 'number') queueMicrotask(() => error({ code: state.mode }));
            else nativeLocate(success, error, options);
          },
        } });
      });
      const page = await context.newPage();
      const errors = [], requests = [], stationRequests = [], countryRequests = [], geocodingRequests = [];
      let failWeather = false, delayWeather = false;
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (request.url().includes('/data/weather-stations/')) stationRequests.push(request.url()); });
      page.on('request', request => { if (request.url().includes('/data/country-temperature/')) countryRequests.push(request.url()); });
      page.on('request', request => { if (request.url().startsWith('https://geocoding-api.open-meteo.com/')) geocodingRequests.push(request.url()); });
      await page.route('**/index.html', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---', hooks + '// --- Configuration ---') });
      });
      await page.route('https://geocoding-api.open-meteo.com/**', route => route.fulfill({ json: { results: new URL(route.request().url()).searchParams.get('name') === 'Micronesia' ? [
        { name: 'Micronesia', country: 'Micronesia', country_code: 'FM', feature_code: 'PCLI', latitude: 6.9, longitude: 158.2, timezone: 'Pacific/Pohnpei' },
      ] : ['Germany', 'Deutschland'].includes(new URL(route.request().url()).searchParams.get('name')) ? [
        { name: 'Germany', country: 'Germany', country_code: 'DE', feature_code: 'PCLI', latitude: 51.5, longitude: 10.5, timezone: 'Europe/Berlin' },
      ] : [
        { name: 'Berlin', admin1: 'Berlin', country: 'Germany', country_code: 'DE', latitude: 52.52, longitude: 13.41, timezone: 'Europe/Berlin' },
        { name: 'Another place with a long name to check narrow screen wrapping', country: 'Germany', latitude: 50, longitude: 13, timezone: 'Europe/Berlin' },
      ] } }));
      await page.route('https://archive-api.open-meteo.com/**', async route => {
        const url = new URL(route.request().url());
        requests.push(url);
        assert.equal(url.searchParams.get('models'), 'era5_land');
        if (delayWeather) await new Promise(resolve => setTimeout(resolve, 800));
        if (failWeather) return route.fulfill({ status: 429, json: {} });
        await route.fulfill({ json: weather(url) });
      });
      const openLocal = async () => {
        await page.click('#settingsBtn');
        await page.selectOption('#datasetSelect', 'local');
      };
      const openDataSource = async () => {
        if (await page.locator('#dataSettings').getAttribute('open') === null) await page.click('#dataSettings > summary');
      };
      const saved = () => page.waitForFunction(() => document.getElementById('localStatus').textContent === 'Saved on this device.');
      const chooseBerlin = async () => {
        await page.fill('#localSearch', 'Berlin');
        await page.locator('#localSearchForm button[type="submit"]').click();
        await page.getByRole('button', { name: 'Berlin, Germany', exact: true }).click();
        await saved();
        assert.equal(await page.locator('#settingsPanel').isVisible(), true, 'Selecting a result must not count as tapping outside Settings');
      };
      await page.goto('http://127.0.0.1:8000/index.html');
      await page.waitForFunction(() => window.localTest?.ready());
      await page.evaluate(() => localTest.frame());
      const global = await page.evaluate(() => localTest.state());
      await openLocal();
      assert.equal(await page.locator('#playBtn').isDisabled(), true);
      await page.waitForFunction(() => document.getElementById('localStatus').textContent === 'Choose a location.');
      assert.equal(await page.locator('#localSource').inputValue(), 'station');
      assert.equal(await page.locator('#colorMode').inputValue(), 'annual');
      await page.click('#viewSettings > summary');
      await page.selectOption('#colorMode', 'value');
      await page.click('#viewSettings > summary');
      await page.selectOption('#localSource', 'era5');
      assert.equal(await page.evaluate(() => deviceLocationTest.calls), 0, 'Opening Local Temperature must not request device location');
      await chooseBerlin();
      assert.ok(requests.length >= 15);
      await page.evaluate(() => localTest.frame());
      const local = await page.evaluate(() => localTest.state());
      assert.ok(local.finite && local.litPixels > 300 && local.minRadius >= 5);
      assert.equal(local.monthRadius, global.monthRadius);
      assert.ok(Math.abs(local.outerRadius - global.outerRadius) < 1e-6);
      assert.equal(local.location, 'Berlin, Germany');
      assert.ok(local.months > 900 && local.labels.length === 5 && !local.overflow);
      await page.screenshot({ path: join(output, name + '-settings.png') });
      await page.click('#settingsBtn');
      await page.click('#stepBackBtn');
      const previous = await page.evaluate(() => localTest.state());
      assert.ok(previous.index < local.index, 'Month stepping changes the data');
      await page.click('#stepForwardBtn');
      assert.equal((await page.evaluate(() => localTest.state())).index, local.index);
      await page.click('#infoBtn');
      assert.equal(await page.locator('#infoLocation').textContent(), 'Berlin, Germany');
      await page.screenshot({ path: join(output, name + '-spiral.png') });
      const legend = await page.evaluate(() => localTest.legend());
      assert.ok(legend.text.includes('Berlin, Germany'));
      assert.ok(legend.text.some(text => text.includes('Open-Meteo')));
      writeFileSync(join(output, name + '-video-legend.png'), Buffer.from(legend.image.split(',')[1], 'base64'));
      await page.evaluate(() => localTest.frame(true));
      await page.waitForTimeout(150);
      const graph = await page.evaluate(() => localTest.state());
      assert.ok(graph.finite && graph.litPixels > 300);
      await page.screenshot({ path: join(output, name + '-unwrapped.png') });

      const loadedRequests = requests.length;
      await page.reload();
      await page.waitForFunction(() => window.localTest?.ready());
      await openLocal();
      await saved();
      assert.equal(requests.length, loadedRequests, 'Reload uses IndexedDB without fetching weather again');
      await page.evaluate(() => localTest.frame());
      assert.equal((await page.evaluate(() => localTest.state())).months, local.months);
      await openDataSource();
      failWeather = true;
      await page.click('#fetchBtn');
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.startsWith('API limit reached'));
      assert.equal((await page.evaluate(() => localTest.state())).months, local.months, 'Network failure preserves saved history');
      assert.ok(requests.at(-1).searchParams.get('start_date') > '2025-01-01', 'Refresh only fetches recent history');
      failWeather = false;

      // Cancel after one successful batch, then resume from that persisted checkpoint.
      delayWeather = true;
      await page.fill('#localSearch', '50, 13');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.getByRole('button', { name: '50.000, 13.000', exact: true }).click();
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.includes('1955-1959'));
      await page.click('#localAction');
      assert.equal(await page.locator('#localStatus').textContent(), 'Download paused.');
      const beforeResume = requests.length;
      delayWeather = false;
      await page.click('#localAction');
      await saved();
      assert.equal(requests[beforeResume].searchParams.get('start_date'), '1954-11-01');
      assert.equal((await page.evaluate(() => localTest.state())).location, '50.000, 13.000');

      // A dataset change must ignore an in-flight local update.
      delayWeather = true;
      await page.click('#fetchBtn');
      await page.selectOption('#datasetSelect', 'temperature');
      await page.waitForFunction(() => localTest.ready() && localTest.state().dataset === 'temperature');
      await page.waitForTimeout(1000);
      assert.equal((await page.evaluate(() => localTest.state())).dataset, 'temperature');
      assert.equal(await page.locator('#localTemperatureControls').isVisible(), false);

      // Exercise the real checked-in NOAA files through the same location controls.
      delayWeather = false;
      await page.selectOption('#datasetSelect', 'local');
      await saved();
      await chooseBerlin();
      await page.selectOption('#localSource', 'station');
      await saved();
      assert.match(await page.locator('#settingsSourceLink').textContent(), /NOAA/);
      await page.evaluate(() => localTest.frame());
      const station = await page.evaluate(() => localTest.state());
      assert.ok(station.stationId && station.finite && station.litPixels > 300 && station.months >= 360 && !station.overflow);
      assert.equal(station.monthRadius, global.monthRadius);
      assert.match(await page.locator('#localStationDetails').textContent(), /1951-1980/);
      await page.screenshot({ path: join(output, name + '-station-settings.png') });
      const alternatives = await page.locator('#localStationSelect option').evaluateAll(options => options.map(option => option.value));
      assert.ok(alternatives.length > 1);
      await page.selectOption('#localStationSelect', alternatives[1]);
      await page.waitForFunction(id => localTest.state().stationId === id, alternatives[1]);
      await saved();
      await page.evaluate(() => localTest.frame());
      await page.click('#settingsBtn');
      await page.click('#infoBtn');
      await page.screenshot({ path: join(output, name + '-station-spiral.png') });
      const stationLegend = await page.evaluate(() => localTest.legend());
      assert.ok(stationLegend.text.some(text => text.includes('NOAA GHCN-Monthly')));
      assert.equal(stationLegend.text.some(text => text.includes('Open-Meteo')), false);
      await page.evaluate(() => localTest.frame(true));
      await page.waitForTimeout(150);
      const stationGraph = await page.evaluate(() => localTest.state());
      assert.ok(stationGraph.finite && stationGraph.litPixels > 300);
      await page.screenshot({ path: join(output, name + '-station-unwrapped.png') });

      const stationRequestCount = stationRequests.length;
      await page.reload();
      await page.waitForFunction(() => window.localTest?.ready());
      await openLocal();
      await saved();
      assert.equal(await page.locator('#localSource').inputValue(), 'station');
      assert.equal((await page.evaluate(() => localTest.state())).stationId, alternatives[1]);
      assert.equal(stationRequests.length, stationRequestCount, 'Saved station choice and data are restored without refetching');
      await openDataSource();
      await page.route('**/data/weather-stations/*/*.json', route => route.fulfill({ json: { invalid: true } }));
      await page.click('#fetchBtn');
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.includes('being updated'));
      assert.equal((await page.evaluate(() => localTest.state())).stationId, alternatives[1], 'Mismatched releases preserve the cached station');
      await page.unroute('**/data/weather-stations/*/*.json');
      await page.click('#localAction');
      await saved();

      await page.fill('#localSearch', '0, 0');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.getByRole('button', { name: '0.000, 0.000', exact: true }).click();
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.includes('No station within 100 km'));
      assert.equal(await page.locator('#playBtn').isDisabled(), true);
      assert.equal(await page.evaluate(() => localTest.ready()), false);
      await page.selectOption('#localStationRadius', '500');
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.includes('No station within 500 km'));
      delayWeather = true;
      await page.selectOption('#localSource', 'era5');
      await page.selectOption('#localSource', 'station');
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.includes('No station within'));
      await page.waitForTimeout(1000);
      assert.equal(await page.evaluate(() => localTest.ready()), false, 'A stale reanalysis response cannot replace a station selection');

      // Country mode uses actual bundled area averages, not the geocoder or weather API.
      delayWeather = false;
      const pointRequestCount = requests.length;
      const geocodingRequestCount = geocodingRequests.length;
      await page.fill('#localSearch', 'Germany');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.getByRole('button', { name: 'Germany (country average)', exact: true }).click();
      await saved();
      await page.evaluate(() => localTest.frame());
      const country = await page.evaluate(() => localTest.state());
      assert.equal(country.countryCode, 'DE');
      assert.equal(country.months, germany.months);
      assert.ok(country.finite && country.litPixels > 300 && !country.overflow);
      assert.equal(country.monthRadius, global.monthRadius);
      assert.equal(requests.length, pointRequestCount, 'Country averages make no point-weather requests');
      assert.equal(geocodingRequests.length, geocodingRequestCount, 'Exact country names work without geocoding');
      assert.equal(await page.locator('#localSource').isVisible(), false, 'Country data has no unnecessary source picker');
      assert.equal(await page.locator('#localCountrySource').isVisible(), false, 'An automatic choice needs no dropdown');
      assert.equal(await page.locator('#localSource option').count(), 2, 'Only the two city sources remain');
      assert.equal(await page.locator('#localStationFields').isVisible(), false);
      assert.equal(await page.locator('#localCountryDetails').textContent(), `${germany.first} to ${germany.last}`);
      assert.match(await page.locator('#settingsSourceLink').textContent(), /Berkeley Earth BEST-HR/);
      await page.screenshot({ path: join(output, name + '-country-settings.png') });
      const countryLegend = await page.evaluate(() => localTest.legend());
      assert.ok(countryLegend.text.includes('Germany (country average)'));
      assert.ok(countryLegend.text.some(text => text.includes('Berkeley Earth BEST-HR (CC BY-NC 4.0)')));
      assert.equal(countryLegend.text.some(text => text.includes('Open-Meteo') || text.includes('NOAA')), false);
      await page.click('#settingsBtn');
      await page.click('#infoBtn');
      await page.screenshot({ path: join(output, name + '-country-spiral.png') });
      await page.evaluate(() => localTest.frame(true));
      await page.waitForTimeout(150);
      const countryGraph = await page.evaluate(() => localTest.state());
      assert.ok(countryGraph.finite && countryGraph.litPixels > 300);
      await page.screenshot({ path: join(output, name + '-country-unwrapped.png') });
      await page.click('#settingsBtn');
      await page.fill('#localSearch', 'France');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.getByRole('button', { name: 'France (country average)', exact: true }).click();
      await saved();
      assert.equal(await page.locator('#localCountrySource').inputValue(), 'cru');
      assert.equal(await page.locator('#localCountrySourceNote').isVisible(), false);
      await page.selectOption('#localCountrySource', 'berkeley');
      await saved();
      assert.match(await page.locator('#infoLocation').textContent(), /includes overseas territories/);
      assert.equal(await page.locator('#localCountrySourceNote').isVisible(), true);
      await page.selectOption('#localCountrySource', 'cru');
      await saved();
      assert.equal(await page.locator('#localCountrySourceNote').isVisible(), false);
      const countryRequestCount = countryRequests.length;
      await page.reload();
      await page.waitForFunction(() => window.localTest?.ready());
      await openLocal();
      await saved();
      assert.equal(await page.locator('#localSource').isVisible(), false);
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, 'FR');
      assert.equal(countryRequests.length, countryRequestCount, 'Country record and selection reload without a new download');
      await openDataSource();
      await page.route('**/data/country-temperature/FR.json', route => route.fulfill({ json: { invalid: true } }));
      await page.click('#fetchBtn');
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.includes('being updated'));
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, 'FR', 'Integrity failures keep the cached country');
      await page.unroute('**/data/country-temperature/FR.json');
      await page.click('#localAction');
      await saved();

      // One search changes geographic scope and restores the last point-source preference.
      await chooseBerlin();
      assert.equal(await page.locator('#localSource').inputValue(), 'station');
      assert.ok((await page.evaluate(() => localTest.state())).stationId);
      await page.fill('#localSearch', 'FR');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.getByRole('button', { name: 'France (country average)', exact: true }).click();
      await saved();
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, 'FR');
      await chooseBerlin();
      await page.selectOption('#localSource', 'era5');
      await saved();
      await page.fill('#localSearch', 'Deutschland');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.getByRole('button', { name: 'Germany (country average)', exact: true }).click();
      await saved();
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, 'DE', 'Localized geocoding results also open country averages');
      assert.equal(await page.getByRole('button', { name: /representative point/ }).count(), 0);
      await page.fill('#localSearch', 'Micronesia');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.includes('No country average'));
      assert.equal(await page.locator('#localResults button').count(), 0);
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, 'DE', 'Unsupported countries never become point estimates');
      await chooseBerlin();
      assert.equal(await page.locator('#localSource').inputValue(), 'era5');
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, undefined);
      await page.screenshot({ path: join(output, name + '-unified-city-settings.png') });

      // Existing saved country points migrate to averages instead of fetching their coordinates.
      const beforeMigration = requests.length;
      await page.evaluate(async () => {
        const { createLocalTemperatureCache } = await import('./local-temperature-data.mjs');
        const cache = createLocalTemperatureCache();
        await cache.set('last-location', { name: 'Germany', countryCode: 'DE', isCountry: true,
          latitude: 51.5, longitude: 10.5, timezone: 'Europe/Berlin' });
        await cache.set('local-source', 'era5');
        await cache.set('local-point-source', 'era5');
      });
      await page.reload();
      await page.waitForFunction(() => window.localTest?.ready());
      await openLocal();
      await saved();
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, 'DE');
      assert.equal(requests.length, beforeMigration, 'Legacy country points do not fetch coordinate temperatures');
      await chooseBerlin();
      const pointSnapshot = await page.evaluate(() => localTest.snapshot());
      await page.locator('#fileUpload').setInputFiles(join(__dirname, '..', 'data', 'country-temperature', 'FR.json'));
      await page.waitForFunction(() => document.getElementById('localStatus').textContent === 'Imported country record.');
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, 'FR');
      assert.equal(await page.locator('#localSource').isVisible(), false);
      await page.locator('#fileUpload').setInputFiles(join(__dirname, '..', 'data', 'weather-stations', alternatives[1].slice(0, 2), alternatives[1] + '.json'));
      await page.waitForFunction(() => document.getElementById('localStatus').textContent === 'Imported station record.');
      assert.equal((await page.evaluate(() => localTest.state())).stationId, alternatives[1]);
      assert.equal(await page.locator('#localSource').inputValue(), 'station');
      assert.equal(await page.locator('#localSource').isVisible(), true);
      await page.locator('#fileUpload').setInputFiles({ name: 'berlin.json', mimeType: 'application/json', buffer: Buffer.from(pointSnapshot) });
      await saved();
      assert.equal(await page.locator('#localSource').inputValue(), 'era5');
      assert.equal((await page.evaluate(() => localTest.state())).location, 'Berlin, Germany');

      // Native browser geolocation opts in once and shares the normal point-source cache.
      assert.equal(await page.evaluate(() => deviceLocationTest.calls), 0, 'Searches and imports must not access device location');
      await context.grantPermissions(['geolocation']);
      await context.setGeolocation({ latitude: 52.52, longitude: 13.41 });
      const beforeLocateGeocoding = geocodingRequests.length;
      await page.getByRole('button', { name: 'Use my location', exact: true }).click();
      await saved();
      await page.evaluate(() => localTest.frame());
      const located = await page.evaluate(() => localTest.state());
      assert.equal(located.location, '52.520, 13.410');
      assert.ok(located.finite && located.litPixels > 300 && !located.overflow);
      assert.equal(await page.locator('#localSearch').inputValue(), located.location);
      assert.equal(await page.locator('#localSource').inputValue(), 'era5');
      assert.equal(geocodingRequests.length, beforeLocateGeocoding, 'Device coordinates need no geocoding');
      assert.equal(await page.evaluate(() => deviceLocationTest.calls), 1);
      assert.equal(JSON.parse(await page.evaluate(() => localTest.snapshot())).location.timezone, 'auto');
      const field = await page.locator('.local-search-field').boundingBox();
      const button = await page.locator('#localLocateBtn').boundingBox();
      assert.ok(button.width >= 36 && button.height >= 36 && button.x >= field.x && button.x + button.width <= field.x + field.width);
      const iconMask = await page.locator('#localLocateBtn span').evaluate(icon => getComputedStyle(icon).maskImage);
      assert.match(iconMask, /locate-fixed\.svg/);
      const iconResponse = await page.request.get('http://127.0.0.1:8000/icons/locate-fixed.svg');
      assert.ok(iconResponse.ok());
      await page.screenshot({ path: join(output, name + '-device-location.png') });
      const locatedRequests = requests.length;
      await page.reload();
      await page.waitForFunction(() => window.localTest?.ready());
      await openLocal();
      await saved();
      assert.equal(await page.evaluate(() => deviceLocationTest.calls), 0, 'Reload restores coordinates without asking the device again');
      assert.equal(requests.length, locatedRequests, 'Located data reloads from IndexedDB');
      assert.equal((await page.evaluate(() => localTest.state())).location, located.location);

      await page.selectOption('#localSource', 'station');
      await saved();
      await page.click('#localLocateBtn');
      await saved();
      assert.equal(await page.locator('#localSource').inputValue(), 'station');
      assert.ok((await page.evaluate(() => localTest.state())).stationId, 'Device location retains the station source');
      await page.fill('#localSearch', 'France');
      await page.locator('#localSearchForm button[type="submit"]').click();
      await page.getByRole('button', { name: 'France (country average)', exact: true }).click();
      await saved();
      await page.click('#localLocateBtn');
      await saved();
      assert.equal(await page.locator('#localSource').isVisible(), true);
      assert.equal(await page.locator('#localSource').inputValue(), 'station');
      assert.equal((await page.evaluate(() => localTest.state())).countryCode, undefined, 'Device coordinates select a point, not a country average');
      await page.selectOption('#localSource', 'era5');
      await saved();

      const beforeFailures = requests.length;
      const retainedMesh = (await page.evaluate(() => localTest.state())).mesh;
      for (const [code, message] of [[1, 'Location access denied.'], [2, 'Unable to get your location.'], [3, 'Location request timed out.']]) {
        await page.evaluate(code => { deviceLocationTest.mode = code; }, code);
        await page.click('#localLocateBtn');
        await page.waitForFunction(message => document.getElementById('localStatus').textContent.startsWith(message), message);
        assert.equal(await page.locator('#localLocateBtn').isDisabled(), false);
        assert.equal(await page.locator('#localAction').isVisible(), false);
        assert.equal((await page.evaluate(() => localTest.state())).mesh, retainedMesh, 'Location errors retain the displayed graph');
      }
      await page.evaluate(() => { Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true }); });
      await page.click('#localLocateBtn');
      await page.waitForFunction(() => document.getElementById('localStatus').textContent.startsWith('Device location unavailable.'));
      assert.equal((await page.evaluate(() => localTest.state())).mesh, retainedMesh);
      assert.equal(requests.length, beforeFailures, 'Location errors never request weather data');
      await page.reload();
      await page.waitForFunction(() => window.localTest?.ready());
      await openLocal();
      await saved();

      // A cancelled or superseded native request must never replace a newer selection.
      await page.evaluate(() => { deviceLocationTest.mode = 'pending'; });
      await page.click('#localLocateBtn');
      assert.equal(await page.locator('#localLocateBtn').isDisabled(), true);
      assert.equal(await page.locator('#localLocateBtn').getAttribute('aria-busy'), 'true');
      await page.click('#localAction');
      assert.equal(await page.locator('#localStatus').textContent(), 'Location request cancelled.');
      await page.evaluate(() => deviceLocationTest.complete());
      assert.equal((await page.evaluate(() => localTest.state())).location, located.location);
      await page.click('#localLocateBtn');
      await chooseBerlin();
      const afterManualSearch = requests.length;
      await page.evaluate(() => deviceLocationTest.complete());
      await page.waitForTimeout(100);
      assert.equal((await page.evaluate(() => localTest.state())).location, 'Berlin, Germany');
      assert.equal(requests.length, afterManualSearch);
      await page.click('#localLocateBtn');
      await page.selectOption('#localSource', 'station');
      await saved();
      await page.evaluate(() => deviceLocationTest.complete());
      assert.ok((await page.evaluate(() => localTest.state())).stationId);
      assert.equal(await page.locator('#localSource').inputValue(), 'station');
      await page.click('#localLocateBtn');
      await page.selectOption('#datasetSelect', 'temperature');
      await page.waitForFunction(() => localTest.ready() && localTest.state().dataset === 'temperature');
      await page.evaluate(() => deviceLocationTest.complete());
      await page.waitForTimeout(100);
      assert.equal((await page.evaluate(() => localTest.state())).dataset, 'temperature');
      assert.equal(await page.locator('#localLocateBtn').isDisabled(), false);
      assert.deepEqual(errors, []);
      console.log(name + ': reanalysis, NOAA stations, Berkeley Earth and CRU countries, and device location passed search, rendering, persistence, errors, and switching checks');
      await context.close();
    }
    console.log('Screenshots: ' + output);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
