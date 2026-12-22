const assert = require('node:assert/strict');
const { mkdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { chromium } = require('playwright');

const output = join(tmpdir(), 'climate-era5');
mkdirSync(output, { recursive: true });
const snapshot = JSON.parse(readFileSync(join(__dirname, '../data/era5-temperature.json'), 'utf8'));
const dailySnapshot = JSON.parse(readFileSync(join(__dirname, '../data/era5-daily.json'), 'utf8'));
const published = { ...snapshot, monthToDate: null };
const month = Object.keys(published.monthly).at(-1);
const partial = structuredClone(published);
// Exercise publication even on days when the real feed has no month-to-date point.
delete partial.monthly[month];
partial.monthToDate = { month, dailyAnomalies: [0.5, 1, 1.5] };
const monthName = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(new Date(month + '-01'));
const range = `${monthName} 1\u20133`;
const januaryMonth = month.slice(0, 4) + '-01';
const january = { ...published, monthly: Object.fromEntries(Object.entries(published.monthly).filter(([date]) => date < januaryMonth)),
  monthToDate: { month: januaryMonth, dailyAnomalies: [0.5, 1, 1.5] } };

const hooks = `
window.era5Test = {
  ready: key => datasetLoader.current?.key === key && timelineStops.length > 0,
  seekDay: ordinal => setPlaybackPosition(timelineStops[ordinal]),
  framePlan: () => videoController.getFramePlan(),
  frame(mix = 0) {
    if (isAnimating) toggleAnimation();
    cameraController.cancelAnimation();
    controls.enableDamping = false;
    layoutTransition = null;
    layoutMix = mix;
    applyLayout();
    activeCamera.position.copy(controls.target).add(new THREE.Vector3(0, 200, 0.0001));
    controls.update();
    setPlaybackPosition(totalIndices);
  },
  state() {
    drawScene();
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 240;
    const context = canvas.getContext('2d');
    context.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let lit = 0;
    for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) lit++;
    const last = generatedGeometryData.at(-1), sides = getSpiralRadialSegments();
    const current = generatedGeometryData[Math.min(Math.floor(animationIndex / (sides * 6)), generatedGeometryData.length - 1)];
    const indices = spiralMesh.geometry.index.array.subarray(-sides * 9, -sides * 3);
    const finalRing = generatedGeometryData.length - 1;
    let joined = false;
    for (let i = 0; i < indices.length; i += 3) {
      const rings = [...indices.slice(i, i + 3)].map(index => Math.floor(index / sides));
      joined ||= rings.includes(finalRing) && rings.includes(finalRing - 1);
    }
    return { lit, count: timelineStops.length, joined, tipPosition: last.decimalYear, graphPhase: last.phase,
      selectedPosition: current.decimalYear, selectedGraphPhase: current.phase,
      metric: document.getElementById('infoTemp').textContent,
      date: document.getElementById('infoMonth').textContent + ' ' + document.getElementById('infoYear').textContent,
      caption: document.getElementById('legendCaption').textContent,
      covers: seasonalColorModel?.yearlyMonthCountAt(endYear) ?? null,
      lineOnly: Boolean(spiralLine && !spiralMesh.visible) };
  },
  videoLegend() {
    const canvas = document.createElement('canvas');
    canvas.width = 1920; canvas.height = 1080;
    const context = canvas.getContext('2d'), text = [];
    context.fillText = value => text.push(value);
    videoController.drawLegend({ canvas, context, layout: { legend: { x: 0, y: 0, width: 620, height: 260 } } });
    return text;
  }
};
`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const [name, viewport] of Object.entries({ desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 } })) {
      const context = await browser.newContext({ viewport, isMobile: name === 'mobile', hasTouch: name === 'mobile',
        serviceWorkers: 'block', acceptDownloads: true });
      const page = await context.newPage(), errors = [], requests = [];
      let activeSnapshot = partial;
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => requests.push(request.url()));
      await page.route('**/index.html', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---', hooks + '// --- Configuration ---') });
      });
      await page.route('**/data/era5-temperature.json', route => route.fulfill({ status: 200,
        contentType: 'application/json', body: JSON.stringify(activeSnapshot) }));
      await page.goto('http://127.0.0.1:8000/index.html');
      await page.waitForFunction(() => window.era5Test?.ready('temperature'));
      assert.equal(await page.locator('#era5Cadence').isHidden(), true);
      await page.selectOption('#datasetSelect', 'era5', { force: true });
      await page.waitForFunction(() => era5Test.ready('era5'));
      assert.equal(await page.locator('#datasetSelect option:checked').textContent(), 'Global Air Temperature');
      await page.evaluate(() => era5Test.frame());
      await page.click('#infoBtn');
      const state = () => page.evaluate(() => era5Test.state());
      const tip = await state();
      assert.equal(tip.count, Object.keys(published.monthly).length);
      assert.equal(tip.metric, '+1.00 \u00b0C');
      assert.ok(tip.joined && tip.lit > 350);
      assert.equal(tip.date, `${monthName} 3 ${month.slice(0, 4)}`);
      const year = Number(month.slice(0, 4)), monthNumber = Number(month.slice(5));
      const monthLength = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      assert.ok(Math.abs(tip.tipPosition - (year + (monthNumber - 2 + 3 / monthLength) / 12)) < 1e-8);
      assert.ok(Math.abs(tip.graphPhase - (monthNumber - 1 + 3 / monthLength) / 12) < 1e-8);
      assert.match(tip.caption, /1991-2020/);
      assert.ok(tip.caption.includes(range) && tip.caption.includes('provisional'));
      assert.equal(tip.covers, Number(month.slice(5, 7)) - 1);
      await page.screenshot({ path: join(output, name + '-spiral.png') });

      await page.click('#stepBackBtn');
      const earlier = await state();
      assert.ok(!earlier.caption.includes('provisional'));
      await page.click('#stepForwardBtn');
      assert.deepEqual(await state(), tip);
      await page.evaluate(() => era5Test.frame(1));
      const graph = await state();
      assert.ok(graph.joined && graph.lit > 350);
      await page.screenshot({ path: join(output, name + '-unwrapped.png') });
      const videoLegend = await page.evaluate(() => era5Test.videoLegend());
      assert.ok(videoLegend.includes('ERA5 | Copernicus Climate Pulse'));
      assert.ok(videoLegend.some(line => line.includes(range) && line.includes('provisional')));

      const download = page.waitForEvent('download');
      await page.locator('#svgExportBtn').evaluate(button => button.click());
      const svg = readFileSync(await (await download).path(), 'utf8');
      assert.doesNotMatch(svg, /id="provisional-tip"/);
      assert.match(svg, /"endIsProvisional":true/);
      assert.ok(svg.includes(tip.date));
      assert.ok(svg.includes(range) && svg.includes('Month to date (provisional)'));
      if (name === 'desktop') {
        const modelDownload = page.waitForEvent('download');
        await page.locator('#exportBtn').evaluate(button => button.click());
        const glb = readFileSync(await (await modelDownload).path());
        const gltf = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
        assert.ok(gltf.nodes.some(node => node.extras?.provisionalEndpoint?.through === month + '-03'));
      }

      activeSnapshot = published;
      await page.locator('#fetchBtn').evaluate(button => button.click());
      await page.waitForFunction(() => document.getElementById('fetchStatus').textContent === 'Success!');
      const final = await state();
      assert.equal(final.count, tip.count, 'publishing must replace the month, not append a duplicate');
      assert.equal(final.covers, tip.covers + 1);
      assert.ok(!final.caption.includes('provisional'));
      assert.equal(requests.filter(url => url.endsWith('/data/era5-temperature.json')).length, 2);
      assert.ok(!requests.some(url => /sites\.ecmwf\.int|corsproxy/.test(url)), 'browser should only fetch the local snapshot');

      activeSnapshot = january;
      await page.locator('#fetchBtn').evaluate(button => button.click());
      await page.waitForFunction(() => document.getElementById('infoMonth').textContent === 'Jan 3');
      for (const mix of [0, 1]) {
        await page.evaluate(mix => era5Test.frame(mix), mix);
        const newYear = await state();
        assert.equal(newYear.count, Object.keys(january.monthly).length + 1, 'New Year geometry must not add an observation');
        assert.ok(newYear.joined && newYear.lit > 350, 'January tip must remain joined in both layouts');
        assert.ok(Math.abs(newYear.graphPhase - 3 / 31 / 12) < 1e-8, 'January tip should grow from the left edge');
      }
      await page.click('#stepBackBtn');
      assert.equal((await state()).date, `Dec ${Number(januaryMonth.slice(0, 4)) - 1}`);

      assert.ok(!requests.some(url => url.endsWith('/data/era5-daily.json')), 'daily history should load on demand');
      await page.click('#settingsBtn');
      await page.locator('#era5Cadence label').filter({ hasText: 'Daily' }).click();
      await page.waitForFunction(() => era5Test.ready('era5daily'));
      assert.equal(await page.locator('#datasetSelect').inputValue(), 'era5');
      const speedSlider = page.locator('#speedSlider');
      assert.equal(await page.locator('label[for="speedSlider"]').textContent(), 'Playback speed');
      assert.equal(await speedSlider.inputValue(), '60');
      assert.equal(await page.locator('#speedValue').textContent(), '60 days/frame');
      for (const [value, units] of [[1, 'day'], [60, 'days']]) {
        await speedSlider.evaluate((slider, rate) => {
          slider.value = rate;
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }, value);
        assert.equal(await page.locator('#speedValue').textContent(), `${value} ${units}/frame`);
        assert.equal(await speedSlider.getAttribute('aria-valuetext'), `${value} ${units} per frame`);
      }
      assert.equal(await page.locator('#tubeToggle').isDisabled(), true);
      const daily = await state();
      assert.equal(daily.count, dailySnapshot.anomalies.length);
      assert.ok(daily.lineOnly && daily.lit > 350 && !daily.caption.includes('provisional'));
      assert.equal((await page.evaluate(() => era5Test.framePlan())).drawSteps, Math.ceil((daily.count - 1) / 60));
      await page.click('#infoBtn');
      await page.evaluate(() => era5Test.frame());
      await page.screenshot({ path: join(output, name + '-daily.png') });
      const sameDay = (Date.parse(month + '-03') - Date.UTC(1940, 0, 1)) / 86400000;
      await page.evaluate(day => era5Test.seekDay(day), sameDay);
      const aligned = await state();
      assert.equal(aligned.date, tip.date);
      assert.equal(aligned.selectedPosition, tip.tipPosition, 'Daily and month-to-date positions should match');
      assert.equal(aligned.selectedGraphPhase, tip.graphPhase, 'Daily and monthly graph positions should match');
      const leap = (Date.UTC(2024, 1, 28) - Date.UTC(1940, 0, 1)) / 86400000;
      await page.evaluate(day => era5Test.seekDay(day), leap);
      assert.equal((await state()).date, 'Feb 28 2024');
      await page.click('#stepForwardBtn');
      const leapEnd = await state();
      assert.equal(leapEnd.date, 'Feb 29 2024');
      assert.ok(Math.abs(leapEnd.selectedGraphPhase - 2 / 12) < 1e-8, 'Leap day should reach the February tick');
      await page.click('#stepForwardBtn');
      assert.equal((await state()).date, 'Mar 1 2024');
      await page.evaluate(() => era5Test.frame(1));
      assert.ok((await state()).lit > 350);
      await page.screenshot({ path: join(output, name + '-daily-unwrapped.png') });
      const decemberEnd = (Date.UTC(2023, 11, 31) - Date.UTC(1940, 0, 1)) / 86400000;
      await page.evaluate(day => era5Test.seekDay(day), decemberEnd);
      assert.equal((await state()).date, 'Dec 31 2023');
      await page.click('#stepForwardBtn');
      const newYearDay = await state();
      assert.equal(newYearDay.date, 'Jan 1 2024');
      assert.ok(Math.abs(newYearDay.selectedGraphPhase - 1 / 31 / 12) < 1e-8);
      assert.ok((await page.evaluate(() => era5Test.videoLegend())).includes('Jan 1 2024'));
      await page.click('#settingsBtn');
      await page.locator('#era5Cadence label').filter({ hasText: 'Monthly' }).click();
      await page.waitForFunction(() => era5Test.ready('era5'));
      assert.equal(await speedSlider.inputValue(), '7');
      assert.equal(await page.locator('#speedValue').textContent(), '7 months/frame');
      assert.equal(await page.locator('#tubeToggle').isEnabled(), true);
      assert.deepEqual(errors, []);
      await context.close();
      console.log(name + ': ERA5 monthly and daily loading, leap-day stepping, layouts, exports and refresh passed');
    }
  } finally { await browser.close(); }
  console.log('Screenshots: ' + output);
})().catch(error => { console.error(error); process.exitCode = 1; });
