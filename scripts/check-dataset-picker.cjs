const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');

const root = process.env.CLIMATE_TEST_URL || 'http://127.0.0.1:8000/';
const output = join(tmpdir(), 'climate-dataset-picker');
mkdirSync(output, { recursive: true });

const hooks = `
window.pickerTest = {
  ready: key => datasetLoader.current?.key === key && timelineStops.length >= 2,
  camera: () => ({ polar: controls.getPolarAngle(), turning: cameraController.isAnimating }),
  preview: start => start ? videoController.startPreview() : videoController.stopPreview(),
  showAll: () => setPlaybackPosition(totalIndices),
  showFirst: () => setPlaybackPosition(timelineStops[0]),
  baselineState() {
    const [first] = generatedGeometryData;
    return {
      index: animationIndex,
      source: datasetLoader.readCurrentData()[0].anomalies[0],
      value: first.displayValue,
      radius: Math.hypot(first.spiralPoint.x, first.spiralPoint.z),
      endValue: formatMetricValue(generatedGeometryData.at(-1).displayValue),
    };
  },
  litPixels() {
    renderer.render(scene, activeCamera);
    const sample = document.createElement('canvas');
    sample.width = 160; sample.height = 120;
    const context = sample.getContext('2d');
    context.drawImage(renderer.domElement, 0, 0, 160, 120);
    const pixels = context.getImageData(0, 0, 160, 120).data;
    let lit = 0;
    for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 25) lit++;
    return lit;
  }
};
`;

async function assertLayout(page, mobile) {
  const { menu, title, transport, utility, timeline, width, overlap, timelineVisible } = await page.evaluate(() => {
    const box = id => document.getElementById(id).getBoundingClientRect().toJSON();
    const menu = document.getElementById('datasetMenu');
    return { menu: box('datasetMenu'), title: box('datasetBtn'), transport: box('transportGroup'), utility: box('buttonGroup'),
      timeline: box('timelineContainer'), width: innerWidth, overlap: menu.scrollWidth > menu.clientWidth,
      timelineVisible: document.body.classList.contains('timeline-visible') };
  });
  assert(transport.right < utility.left, 'transport and utility groups must not overlap');
  assert(menu.top >= 8 && menu.left >= 8 && menu.right <= width - 8 && !overlap, 'menu fits the viewport');
  assert(menu.top > title.bottom && menu.left === title.left, 'menu opens below the title');
  assert(menu.bottom < utility.top && title.right <= width - 8, 'title and menu fit without covering the controls');
  if (!mobile) assert(timeline.right < utility.left, 'desktop timeline does not overlap utilities');
  if (timelineVisible) assert(menu.bottom < timeline.top, 'menu clears the visible timeline');
}

(async () => {
  const { selectBrowserDataset } = await import('./browser-dataset.mjs');
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const [name, viewport] of Object.entries({
      desktop: { width: 1280, height: 800 }, mobile: { width: 280, height: 568 }, landscape: { width: 667, height: 320 }
    })) {
      const mobile = name !== 'desktop';
      const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route(url => url.pathname.endsWith('/index.html'), async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---', hooks + '// --- Configuration ---') });
      });
      const button = page.locator('#datasetBtn'), menu = page.locator('#datasetMenu');
      const north = menu.getByRole('menuitemradio', { name: 'Northern Hemisphere Temperature' });
      const seaIce = menu.getByRole('menuitem', { name: 'Sea Ice', exact: true });
      const iceVolume = menu.getByRole('menuitemradio', { name: 'Arctic Sea Ice Volume', exact: true });
      const antarcticExtent = menu.getByRole('menuitemradio', { name: 'Antarctic Sea Ice Extent', exact: true });
      const seaIceSeries = page.locator('#seaIceSeries');
      const press = locator => mobile ? locator.tap() : locator.click();
      const waitFor = key => page.waitForFunction(key => window.pickerTest?.ready(key), key);
      await page.goto(new URL('index.html', root).href);
      await waitFor('temperature');
      await page.evaluate(() => pickerTest.showAll());
      assert(await page.evaluate(() => pickerTest.litPixels()) > 100, 'spiral is visible');
      assert.equal(await menu.isVisible(), false);
      assert.equal(await page.locator('#datasetTitle').textContent(), 'Global Temperature');
      await page.screenshot({ path: join(output, name + '-closed.png') });

      const settings = page.locator('#settingsBtn');
      const view = page.locator('#viewSettings > summary');
      const advanced = page.locator('#advancedSettings > summary');
      const baselineToggle = page.locator('#preIndustrialBaselineToggle');
      const baselineLabel = page.locator('label[for="preIndustrialBaselineToggle"]');
      const baselineSettings = page.locator('#temperatureBaselineSettings');
      await press(settings);
      await press(view);
      assert.equal(await baselineLabel.isVisible(), false, 'baseline lives under Advanced');
      await press(advanced);
      assert.equal(await baselineToggle.isChecked(), false);
      await page.evaluate(() => pickerTest.showFirst());
      const original = await page.evaluate(() => pickerTest.baselineState());
      await press(baselineLabel);
      const rebased = await page.evaluate(() => pickerTest.baselineState());
      assert.ok(Math.abs(rebased.value - original.value - 0.19) < 1e-10);
      assert.equal(rebased.index, original.index, 'rebasing retains the current month');
      assert.equal(rebased.source, original.source, 'the source stays untouched');
      assert.notEqual(rebased.radius, original.radius);
      assert.match(await page.locator('#legendCaption').textContent(), /1850.1900 \(estimated\)/);
      assert.match(await page.locator('#infoDescription').textContent(), /1850.1900/);
      await page.screenshot({ path: join(output, name + '-pre-industrial-baseline.png') });
      if (!mobile) {
        await press(page.locator('#exportSettings > summary'));
        const [download] = await Promise.all([page.waitForEvent('download'), press(page.locator('#svgExportBtn'))]);
        const svg = await readFile(await download.path(), 'utf8');
        assert.ok(svg.includes('1850\u20131900') && svg.includes(rebased.endValue), 'SVG identifies and uses the selected baseline');
        await press(page.locator('#exportSettings > summary'));
      }
      await press(baselineLabel);
      assert.deepEqual(await page.evaluate(() => pickerTest.baselineState()), original);
      await press(baselineLabel);
      await press(advanced);
      await press(view);
      await press(settings);
      await page.evaluate(() => pickerTest.showAll());

      await press(button);
      await menu.waitFor();
      assert.equal(await menu.getByRole('menuitemradio', { name: 'Global Temperature', exact: true })
        .getAttribute('aria-checked'), 'true');
      if (mobile) assert.equal(await page.locator('body').evaluate(body => body.classList.contains('timeline-visible')), false);
      await assertLayout(page, mobile);
      await page.screenshot({ path: join(output, name + '-open.png') });
      if (mobile) await press(north);
      else {
        const camera = await page.evaluate(() => pickerTest.camera());
        await page.keyboard.press('ArrowDown');
        assert(await north.evaluate(option => option === document.activeElement));
        assert.deepEqual(await page.evaluate(() => pickerTest.camera()), camera);
        await page.keyboard.press('Enter');
        assert(await button.evaluate(opener => opener === document.activeElement));
      }
      await waitFor('temperaturenorth');
      assert.equal(await menu.isVisible(), false);
      assert.equal(await page.locator('#datasetTitle').textContent(), 'Northern Hemisphere Temperature');
      assert.equal(await page.locator('#datasetSelect').inputValue(), 'temperature');
      assert(await page.locator('#gistempRegion input[value="temperaturenorth"]').isChecked());
      assert.equal(await baselineSettings.getAttribute('hidden'), '');
      const northState = await page.evaluate(() => pickerTest.baselineState());
      assert.equal(northState.value, northState.source, 'the global offset does not apply to a hemisphere');

      await press(button);
      assert.equal(await seaIce.getAttribute('aria-expanded'), 'false');
      assert.equal(await iceVolume.count(), 0, 'Sea Ice choices are hidden until expanded');
      if (mobile) {
        await press(seaIce);
        assert.equal(await seaIce.getAttribute('aria-expanded'), 'true');
        await press(antarcticExtent);
      } else {
        await page.keyboard.press('s');
        await page.keyboard.press('s');
        assert(await seaIce.evaluate(row => row === document.activeElement));
        await page.keyboard.press('ArrowRight');
        assert(await iceVolume.evaluate(row => row === document.activeElement), 'volume is the first sea ice choice');
        await page.keyboard.press('ArrowLeft');
        assert.equal(await seaIce.getAttribute('aria-expanded'), 'false');
        assert(await seaIce.evaluate(row => row === document.activeElement));
        await page.keyboard.press('Enter');
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
        assert(await antarcticExtent.evaluate(row => row === document.activeElement));
        await page.keyboard.press('Enter');
      }
      await waitFor('antarctic');
      assert.equal(await page.locator('#datasetTitle').textContent(), 'Antarctic Sea Ice Extent');
      assert.equal(await page.locator('#datasetSelect option:checked').textContent(), 'Sea Ice');
      assert(await seaIceSeries.locator('input[value="antarctic"]').isChecked());
      await press(button);
      assert.equal(await seaIce.getAttribute('aria-expanded'), 'true');
      assert.equal(await antarcticExtent.getAttribute('aria-checked'), 'true');
      await assertLayout(page, mobile);
      await page.screenshot({ path: join(output, name + '-sea-ice-menu.png') });

      await press(page.locator('#settingsBtn'));
      await page.locator('#datasetSelect').selectOption('sealevel');
      await waitFor('sealevel');
      assert.equal(await seaIceSeries.isVisible(), false);
      await page.locator('#datasetSelect').selectOption({ label: 'Sea Ice' });
      await waitFor('arcticvolume');
      assert.equal(await page.locator('#datasetTitle').textContent(), 'Arctic Sea Ice Volume');
      assert.match(await page.locator('#settingsSourceLink').textContent(), /PIOMAS/);
      assert(await seaIceSeries.locator('input[value="arcticvolume"]').isChecked());
      assert(await seaIceSeries.evaluate(group => group.scrollWidth <= group.clientWidth
        && [...group.querySelectorAll('span')].every(text => text.scrollWidth <= text.clientWidth)), 'Sea Ice controls fit');
      await page.screenshot({ path: join(output, name + '-sea-ice-settings.png') });
      await press(seaIceSeries.getByText('Arctic extent', { exact: true }));
      await waitFor('arctic');
      assert.equal(await page.locator('#datasetTitle').textContent(), 'Arctic Sea Ice Extent');
      if (!mobile) {
        await selectBrowserDataset(page, 'antarctic');
        await waitFor('antarctic');
      }
      await page.locator('#datasetSelect').selectOption('sealevel');
      await waitFor('sealevel');
      assert.equal(await page.locator('#datasetTitle').textContent(), 'Global Sea Level');
      await page.evaluate(() => pickerTest.preview(true));
      assert.equal(await button.isVisible(), false, 'title is hidden during video preview');
      await page.evaluate(() => pickerTest.preview(false));
      assert.equal(await button.isVisible(), true);
      await press(button);
      assert.equal(await page.locator('#settingsPanel').isVisible(), false);
      assert.equal(await menu.getByRole('menuitemradio', { name: 'Global Sea Level' }).getAttribute('aria-checked'), 'true');
      if (mobile) {
        await page.touchscreen.tap(viewport.width - 4, viewport.height / 2);
        assert.equal(await menu.isVisible(), false);
        await page.evaluate(() => {
          document.getElementById('transportGroup').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
          document.getElementById('datasetBtn').click();
        });
        await assertLayout(page, true);
      } else {
        await page.keyboard.press('Escape');
        assert.equal(await menu.isVisible(), false);
        assert(await button.evaluate(opener => opener === document.activeElement));
        await page.keyboard.press('ArrowDown');
        assert.equal(await menu.isVisible(), true);
        await page.keyboard.press('Tab');
        assert.equal(await menu.isVisible(), false);
        assert(await menu.evaluate(list => !list.contains(document.activeElement)));
        await press(button);
      }
      await press(menu.getByRole('menuitemradio', { name: 'Local Temperature' }));
      assert.equal(await menu.isVisible(), false);
      assert.equal(await page.locator('#datasetSelect').inputValue(), 'local');
      assert(await page.locator('#localSearch').isVisible());
      const autoHideToggle = page.locator('#autoHideControlsToggle');
      const autoHideLabel = page.locator('label[for="autoHideControlsToggle"]');
      const openInterface = async () => {
        await press(page.locator('#viewSettings > summary'));
        assert.equal(await autoHideLabel.isVisible(), false);
        await press(page.locator('#advancedSettings > summary'));
      };
      const waitForControls = (visible = [], timeline = false) => page.waitForFunction(({ visible, timeline }) => {
        const controls = document.querySelectorAll('#datasetHeader, #transportGroup, #buttonGroup');
        return [...controls].every(control => control.classList.contains('control-hidden') !== visible.includes(control.id))
          && document.getElementById('timelineContainer').classList.contains('collapsed') !== timeline;
      }, { visible, timeline });
      const moveNear = async id => {
        const { x, y, width, height } = await page.locator('#' + id).boundingBox();
        await page.mouse.move(x + width / 2, y + height / 2 - (id === 'timelineContainer' ? 20 : 0));
      };
      await openInterface();
      await press(autoHideLabel);
      assert.equal(await autoHideToggle.isChecked(), true);
      await page.reload();
      await waitFor('temperature');
      await waitForControls();
      assert(await page.locator('#settingsBtn').evaluate(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2).tagName === 'CANVAS';
      }), 'hidden controls do not intercept clicks');
      if (mobile) {
        const x = viewport.width / 2, y = viewport.height / 2;
        await page.touchscreen.tap(x, y);
        await page.touchscreen.tap(x, y);
        await page.waitForTimeout(600);
        assert(await page.locator('#datasetHeader').evaluate(header => header.classList.contains('control-hidden')),
          'double tap remains a camera gesture');
        await page.touchscreen.tap(x, y);
        await waitForControls(['datasetHeader', 'transportGroup', 'buttonGroup'], true);
      } else {
        await page.mouse.move(28, 8);
        await waitForControls(['datasetHeader']);
        await moveNear('playBtn');
        await waitForControls(['transportGroup']);
        await moveNear('settingsBtn');
        await waitForControls(['buttonGroup']);
        await moveNear('timelineContainer');
        await waitForControls([], true);
        await page.mouse.move(viewport.width / 2, viewport.height / 2);
        await waitForControls();
        await page.keyboard.press('Tab');
        assert(await button.evaluate(opener => opener === document.activeElement));
        await waitForControls(['datasetHeader']);
        await moveNear('settingsBtn');
      }
      await press(page.locator('#settingsBtn'));
      assert(await page.locator('#datasetSelect').isVisible());
      await openInterface();
      await press(autoHideLabel);
      assert.equal(await autoHideToggle.isChecked(), false);
      assert.equal(await button.evaluate(opener => opener.closest('#datasetHeader').classList.contains('control-hidden')), false);
      if (!mobile) {
        await page.goto(new URL('index.html?embed=full&dataset=antarctic', root).href);
        await waitFor('antarctic');
        assert.equal(await page.locator('#datasetTitle').textContent(), 'Antarctic Sea Ice Extent');
        await press(button);
        assert.equal(await antarcticExtent.getAttribute('aria-checked'), 'true');
      }
      assert.deepEqual(errors, []);
      await context.close();
      console.log(name + ': picker, synchronized settings, layout, and auto-hide passed');
    }
    console.log('Screenshots: ' + output);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
