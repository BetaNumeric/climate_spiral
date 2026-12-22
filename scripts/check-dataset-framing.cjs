const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { logBrowserErrors } = require('./browser-test-hooks.cjs');

const output = process.env.CLIMATE_FRAMING_OUTPUT || join(tmpdir(), 'climate-dataset-framing');
mkdirSync(output, { recursive: true });
const volumeDatasets = new Set(['arcticvolume']);

const hooks = `
import { getVideoOrbitFrame } from './video-export.mjs';
window.framingTest = {
  ready: () => Boolean(spiralMesh && monthLabelsGroup?.children.length === 12),
  topView() {
    layoutTransition = null;
    layoutMix = 0;
    applyLayout();
    cameraController.cancelAnimation();
    controls.enableDamping = false;
    if (isAnimating) toggleAnimation();
    setPlaybackPosition(totalIndices);
    activeCamera.zoom = 1;
    activeCamera.position.copy(controls.target).add(new THREE.Vector3(0, 120, 0));
    activeCamera.updateProjectionMatrix();
    controls.update();
  },
  graphView() {
    layoutMix = 1;
    applyLayout();
    setSpiralTargetY(spiralHeight / 2);
    activeCamera.position.copy(controls.target).add(new THREE.Vector3(0, 120, 0.0001));
    controls.update();
  },
  viewBounds(view, layout = 0) {
    this.topView();
    if (layout !== 0) { layoutMix = layout; applyLayout(); }
    if (view === 'front') {
      activeCamera.position.copy(controls.target).add(new THREE.Vector3(0, 0, 120));
      controls.update();
    }
    return this.bounds();
  },
  bounds() {
    drawScene();
    const { width, height } = renderer.domElement;
    const gl = renderer.getContext();
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let left = width, right = 0, bottom = height, top = 0;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) <= 20) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        bottom = Math.min(bottom, y);
        top = Math.max(top, y);
      }
    }
    return { left, right, bottom, top, width, height, cameraTop: orthographicCamera.top };
  },
  tiltFrames() {
    this.topView();
    return Array.from({ length: 17 }, (_, step) => {
      const polar = step * Math.PI / 32;
      activeCamera.position.setFromSphericalCoords(120, polar, 0).add(controls.target);
      controls.update();
      updateOrthographicFrustum();
      return orthographicCamera.top;
    });
  },
  graphState() {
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
    const scale = getActiveDisplay();
    const values = getReferenceValues();
    const labelEdges = tempLabelGroup.children.map((label, index) => {
      const text = Math.round(scale.fromSpiralValue(values[index])) + ' ' + scale.unit;
      const image = label.material.map.image;
      const width = image.getContext('2d').measureText(text).width * 6 / image.width * label.scale.x;
      return new THREE.Vector3(label.position.x - width / 2, label.position.y, label.position.z)
        .project(activeCamera).x;
    });
    return { litPixels, leftLabelEdge: Math.min(...labelEdges),
      finite: spiralMesh.geometry.attributes.position.array.every(Number.isFinite) };
  },
  state() {
    renderer.render(scene, activeCamera);
    const pixels = new Uint8Array(4 * 64 * 64);
    const gl = renderer.getContext();
    gl.readPixels(Math.floor(renderer.domElement.width / 2) - 32,
      Math.floor(renderer.domElement.height / 2) - 32, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let litPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) litPixels++;
    }
    return {
      mesh: spiralMesh.uuid,
      dataset: currentDatasetKey,
      outerRadius: getSpiralRadius(getOuterRingValue(currentMaxAnomaly)),
      dataRadius: getSpiralRadius(currentMaxAnomaly),
      monthRadius: Math.hypot(monthLabelsGroup.children[0].position.x, monthLabelsGroup.children[0].position.z),
      monthScreen: monthLabelsGroup.children[0].getWorldPosition(new THREE.Vector3()).project(activeCamera).toArray(),
      graphWidth: monthlyLayout.width,
      cameraTop: orthographicCamera.top,
      videoHalfHeight: getVideoOrbitFrame(getYearLabelRadius(),
        getFramingHeight() / 2, 16 / 9, null, CONFIG.sceneScale).visibleHalfHeight,
      height: spiralHeight,
      metric: document.getElementById('infoTemp').textContent,
      legend: Array.from(document.querySelectorAll('.legend-labels span'), label => label.textContent),
      referenceValues: getActiveDataset().kind === 'sea-ice'
        ? getReferenceValues().map(getActiveDisplay().fromSpiralValue) : null,
      referenceRadii: getActiveDataset().kind === 'sea-ice'
        ? getReferenceValues().map(getSpiralRadius) : null,
      colorMax: getActiveDataset().kind === 'sea-ice' ? getActiveDisplay().legendRange[1] : null,
      litPixels,
    };
  },
  heightState() {
    return { key: currentDatasetKey, height: spiralHeight, spacing: CONFIG.heightPerYear,
      years: endYear - startYear + 1, endYear, lineWidth: getLineWidth(),
      visibleYears: yearLabelsGroup.children.filter(label => label.visible).length,
      month: document.getElementById('infoMonth').textContent + ' ' + document.getElementById('infoYear').textContent,
      meshSpacing: spiralMesh.geometry.layoutMorph.builtSpacing,
      clipHeight: getVideoFraming([{ layout: 1 }]).height,
      framingHeight: getFramingHeight() };
  },
  addReferenceYear() {
    const { input, source } = datasetLoader.current;
    return datasetLoader.tryApplyData(input + '\\n' + (endYear + 1) + ' 40'.repeat(12), source);
  },
  loadLongRecord() {
    const segments = document.getElementById('curveSegments');
    segments.value = '3';
    segments.dispatchEvent(new Event('change', { bubbles: true }));
    const header = datasetLoader.current.input.split('\\n', 1)[0];
    const rows = Array.from({ length: 340 }, (_, i) => (1681 + i) + ' 40'.repeat(12));
    return datasetLoader.tryApplyData([header, ...rows].join('\\n'), 'Test fixture');
  },
  previewBounds(view) {
    document.getElementById('videoCamera').value = view;
    document.getElementById('videoViewList').replaceChildren();
    videoController.startPreview();
    if (!videoController.isPreviewing) throw new Error('Camera preview did not start');
    try { return this.bounds(); }
    finally { videoController.stopPreview(); }
  },
};
`;

async function checkTopFit(page, name) {
  const frameSizes = () => page.evaluate(() => framingTest.tiltFrames());
  const toggle = page.locator('#fitTopViewToggle');
  assert.equal(await toggle.isChecked(), true, name + ': fit should be on by default');
  const fitted = await frameSizes();
  await toggle.evaluate(input => input.click());
  const base = await frameSizes();
  assert.ok(base.every(size => size === base[0]), name + ': disabling fit should fix the zoom');
  await toggle.evaluate(input => input.click());
  assert.ok(fitted[0] < base[0] && fitted.at(-1) === base.at(-1), name + ': top fit should retain side framing');
  assert.ok(fitted.every((size, i) => i === 0 || size > fitted[i - 1]), name + ': zoom reverses during the tilt');
  assert.ok(fitted[1] - fitted[0] < fitted[8] - fitted[7]
    && fitted.at(-1) - fitted.at(-2) < fitted[8] - fitted[7], name + ': zoom should ease into both endpoints');

  for (const view of ['top', 'front']) {
    const { left, right, bottom, top, width, height, cameraTop } = await page.evaluate(view => framingTest.viewBounds(view), view);
    assert.ok(Math.abs(cameraTop - fitted[view === 'top' ? 0 : fitted.length - 1]) < 1e-8,
      name + ' ' + view + ': rendered framing does not follow the tilt');
    assert.ok(left >= 2 && right < width - 2 && bottom >= 2 && top < height - 2 && right > left,
      name + ' fitted ' + view + ': canvas is blank or clipped');
    await page.screenshot({ path: join(output, name + '-fit-' + view + '.png') });
  }

  const setSpacing = value => page.locator('#spacingSlider').evaluate((input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await setSpacing('0.8');
  const taller = await frameSizes();
  assert.ok(Math.abs(taller[0] - fitted[0]) < 1e-8 && taller.at(-1) > fitted.at(-1),
    name + ': a taller spiral should only affect side framing');
  await setSpacing('0.24');

  await page.evaluate(() => framingTest.graphView());
  const fittedGraph = (await page.evaluate(() => framingTest.state())).cameraTop;
  await toggle.evaluate(input => input.click());
  assert.equal((await page.evaluate(() => framingTest.state())).cameraTop, fittedGraph, name + ': unwrapped framing changed');
  assert.deepEqual(await frameSizes(), base, name + ': turning off fit should restore the original framing');
  await toggle.evaluate(input => input.click());
}

(async () => {
  const { listBrowserDatasets, selectBrowserDataset } = await import('./browser-dataset.mjs');
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const [name, viewport] of Object.entries({
      desktop: { width: 1280, height: 800 },
      mobile: { width: 390, height: 844 },
    })) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      const page = await context.newPage();
      const errors = [];
      const archivedRequests = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (/oras5|giomas/i.test(request.url())) archivedRequests.push(request.url());
      });
      logBrowserErrors(context);
      await page.route(/\/index\.html(?:\?.*)?$/, async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---',
          hooks + '// --- Configuration ---') });
      });
      await page.goto('http://127.0.0.1:8000/index.html');
      await page.waitForFunction(() => window.framingTest?.ready());
      const spacingOption = mode => page.locator(`input[name="yearSpacingMode"][value="${mode}"]`);
      const setSpacingMode = mode => spacingOption(mode).evaluate(input => input.click());
      const match = spacingOption('matched');
      const slider = page.locator('#spacingSlider');
      const heightState = () => page.evaluate(() => framingTest.heightState());
      assert.equal(await match.isChecked(), true);
      assert.equal(await slider.isEnabled(), true);
      const initial = await heightState();
      assert.equal(initial.framingHeight, initial.years * initial.lineWidth);
      assert.equal(initial.spacing, initial.lineWidth, 'Global Temperature uses its Tight Fit pitch');
      await page.click('#settingsBtn');
      await page.click('#viewSettings > summary');
      for (const mode of ['matched', 'tight']) {
        await setSpacingMode(mode);
        await slider.focus();
        assert.equal(await spacingOption(mode).isChecked(), true, 'Focusing the slider preserves the mode');
        await slider.press('ArrowRight');
        assert.equal(await spacingOption('manual').isChecked(), true, 'Moving the slider selects Manual');
        assert.equal((await heightState()).spacing, Number(await slider.inputValue()));
      }
      await slider.evaluate(input => {
        input.value = '0.24';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.click('#viewSettings > summary');
      await page.click('#settingsBtn');
      const datasets = await listBrowserDatasets(page);
      assert.deepEqual(datasets, ['local', 'temperature', 'era5', 'ocean', 'land', 'arcticvolume', 'arctic', 'antarctic',
        'sealevel', 'oceanph', 'co2', 'methane']);
      const states = [];
      for (const dataset of datasets.filter(key => key !== 'local')) {
        if (dataset !== 'temperature') {
          const previousMesh = (await page.evaluate(() => framingTest.state())).mesh;
          await selectBrowserDataset(page, dataset);
          await page.waitForFunction(mesh => framingTest.ready() && framingTest.state().mesh !== mesh, previousMesh);
        }
        await page.evaluate(() => framingTest.topView());
        const state = await page.evaluate(() => framingTest.state());
        states.push(state);
        assert.equal(state.dataset, dataset);
        assert.ok(state.litPixels > 0, dataset + ' has a blank canvas');
        if (dataset === 'temperature' || dataset === datasets.at(-1) || volumeDatasets.has(dataset)) {
          await page.screenshot({ path: join(output, name + '-' + dataset + '.png') });
        }
        if (dataset === 'temperature') {
          for (const view of ['top', 'front']) {
            const { left, right, bottom, top, width, height } = await page.evaluate(view => framingTest.viewBounds(view), view);
            assert.ok(left >= 2 && right < width - 2 && bottom >= 2 && top < height - 2,
              name + ' ' + view + ': visible geometry touches the canvas edge');
            assert.ok((right - left) / Math.min(width, height) > (name === 'mobile' ? 0.84 : 0.8),
              name + ' ' + view + ': spiral and labels leave too much space');
            if (view === 'front') await page.screenshot({ path: join(output, name + '-temperature-front.png') });
          }
          await checkTopFit(page, name);
          await page.evaluate(() => framingTest.topView());
        }
        if (volumeDatasets.has(dataset)) {
          assert.match(state.metric, /10\u00b3 km\u00b3/);
          assert.deepEqual(state.legend, ['0', '10', '20', '30', '40']);
          assert.deepEqual(state.referenceValues, [10, 20, 30, 40]);
          assert.equal(state.colorMax, 40);
          assert.ok(state.dataRadius / state.outerRadius > 0.8 && state.dataRadius < state.outerRadius,
            'PIOMAS should fill most of its reference circles without extending past the outer ring');
          state.referenceRadii.forEach((radius, index) => {
            assert.ok(Math.abs(radius - (index + 1) * 5) < 1e-6, dataset + ': volume reference radius');
          });
          await page.click('#infoBtn');
          await page.screenshot({ path: join(output, name + '-' + dataset + '-legend.png') });
          await page.evaluate(() => framingTest.graphView());
          await page.waitForTimeout(150);
          const graph = await page.evaluate(() => framingTest.graphState());
          assert.ok(graph.finite && graph.litPixels > 300, 'Volume graph is blank or invalid');
          assert.ok(graph.leftLabelEdge >= -1, 'Volume guide labels are clipped');
          await page.screenshot({ path: join(output, name + '-' + dataset + '-unwrapped.png') });
          await page.click('#infoBtn');
          await page.evaluate(() => framingTest.topView());
        } else if (dataset === 'arctic' || dataset === 'antarctic') {
          assert.match(state.metric, /M km\u00b2/);
          assert.deepEqual(state.legend, ['0', '5', '10', '15', '20']);
          assert.deepEqual(state.referenceValues, [5, 10, 15, 20]);
        }
      }
      console.log(name + ': ' + JSON.stringify(states.map(({ dataset, outerRadius, dataRadius, monthRadius, graphWidth, cameraTop, height }) =>
        ({ dataset, outerRadius, dataRadius, monthRadius, graphWidth, cameraTop, height }))));
      for (const state of states.slice(1)) {
        assert.ok(Math.abs(state.outerRadius - states[0].outerRadius) < 1e-6, state.dataset + ': outer radius');
        assert.ok(Math.abs(state.monthRadius - states[0].monthRadius) < 1e-6, state.dataset + ': month radius');
        assert.ok(Math.abs(state.cameraTop - states[0].cameraTop) < 1e-6, state.dataset + ': camera scale');
        assert.ok(Math.abs(state.videoHalfHeight - states[0].videoHalfHeight) < 1e-6, state.dataset + ': video scale');
        assert.ok(Math.abs(state.monthScreen[0] - states[0].monthScreen[0]) < 1e-4, state.dataset + ': label screen x');
        assert.ok(Math.abs(state.monthScreen[1] - states[0].monthScreen[1]) < 1e-4, state.dataset + ': label screen y');
        assert.ok(Math.abs(state.graphWidth - states[0].graphWidth) < 1e-6, state.dataset + ': graph width');
      }

      assert.equal(await match.isChecked(), false);
      await slider.evaluate(input => {
        input.value = '0.35';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await setSpacingMode('matched');
      assert.equal(await slider.isEnabled(), true);
      const setWidth = value => page.locator('#thicknessSlider').evaluate((input, value) => {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
      await selectBrowserDataset(page, 'temperature');
      await page.waitForFunction(() => framingTest.ready() && framingTest.heightState().key === 'temperature');
      assert.equal(await page.evaluate(() => framingTest.addReferenceYear()), null);
      assert.ok(Math.abs((await heightState()).height - initial.height - initial.lineWidth) < 1e-8);
      await setWidth('0.8');
      const updated = await heightState();
      assert.equal(updated.years, initial.years + 1);
      assert.equal(updated.spacing, updated.lineWidth);
      await setSpacingMode('tight');
      assert.equal((await heightState()).height, updated.height);
      await setSpacingMode('matched');

      await selectBrowserDataset(page, 'arcticvolume');
      await page.waitForFunction(() => framingTest.ready() && framingTest.heightState().key === 'arcticvolume');
      const matched = await heightState();
      assert.ok(Math.abs(matched.height - updated.height) < 1e-8, 'A shorter record matches the updated reference');
      assert.ok(matched.spacing > updated.spacing, 'The shorter record needs more room per year');
      assert.equal(matched.framingHeight, Math.max(updated.height, matched.height));
      assert.equal(matched.clipHeight, matched.height, 'Export uses the matched height');
      assert.equal(matched.meshSpacing, matched.spacing, 'Rebuilt geometry uses the exact spacing');
      const matchedBounds = await page.evaluate(() => framingTest.viewBounds('front'));
      assert.ok(matchedBounds.bottom > 1 && matchedBounds.top < matchedBounds.height - 2
        && matchedBounds.bottom < matchedBounds.top, 'Matched side view is visible and not clipped');
      await page.screenshot({ path: join(output, name + '-matched-front.png') });
      await setSpacingMode('manual');
      assert.equal(await slider.isDisabled(), false);
      assert.equal((await heightState()).spacing, 0.35, 'Turning off matching restores the previous manual spacing');

      await selectBrowserDataset(page, 'temperaturenorth');
      await page.waitForFunction(() => framingTest.ready() && framingTest.heightState().key === 'temperaturenorth');
      assert.equal(await page.evaluate(() => framingTest.loadLongRecord()), null);
      await setWidth('1.5');
      await setSpacingMode('matched');
      const long = await heightState();
      assert.ok(Math.abs(long.spacing - long.lineWidth * 1.05) < 1e-8);
      assert.equal(long.height, long.years * long.spacing);
      assert.ok(long.height > 100 && long.framingHeight === long.height);
      const fitTop = (await page.evaluate(() => framingTest.viewBounds('top'))).cameraTop;
      for (const [view, layout] of [['spiral-front', 0], ['graph-front', 1]]) {
        const bounds = await page.evaluate(layout => framingTest.viewBounds('front', layout), layout);
        const toolbarTop = await page.locator('#bottomWrapper').evaluate(bar => bar.getBoundingClientRect().top / innerHeight);
        assert.ok(bounds.bottom / bounds.height > 1 - toolbarTop, `${name} ${view}: stack overlaps the bottom controls`);
        const preview = await page.evaluate(view => framingTest.previewBounds(view), view);
        for (const each of [bounds, preview]) {
          assert.ok(each.bottom >= 2 && each.top < each.height - 2 && each.top - each.bottom > each.height * 0.65,
            `${name} ${view}: tall stack should fill the frame without clipping: ${JSON.stringify(each)}`);
        }
        await page.screenshot({ path: join(output, name + '-long-' + view + '.png') });
      }

      const before = await heightState();
      await page.click('#settingsBtn');
      await page.locator('#viewSettings > summary').click();
      await page.getByText('Tight Fit', { exact: true }).click();
      assert.equal(await spacingOption('tight').isChecked(), true);
      assert.ok(await page.locator('.settings-body').evaluate(body => body.scrollWidth <= body.clientWidth));
      await page.screenshot({ path: join(output, name + '-tight-fit-settings.png') });
      await page.getByRole('button', { name: 'Close settings' }).click();
      let tight = await heightState();
      assert.equal(tight.spacing, tight.lineWidth);
      assert.equal(tight.meshSpacing, tight.spacing);
      assert.equal(tight.month, before.month);
      assert.equal(await slider.isEnabled(), true);
      await page.locator('#tubeToggle').evaluate(input => input.click());
      await setWidth('0.05');
      tight = await heightState();
      assert.equal(tight.spacing, tight.lineWidth);
      assert.equal(tight.meshSpacing, tight.spacing);
      assert.equal(tight.month, before.month);
      assert.ok(tight.visibleYears < long.visibleYears && tight.visibleYears > 0);
      assert.ok(Math.abs((await page.evaluate(() => framingTest.viewBounds('top'))).cameraTop - fitTop) < 1e-8);
      await setSpacingMode('manual');
      assert.equal((await heightState()).spacing, 0.35);
      if (name === 'desktop') {
        await page.route('**/data/GLB.Ts+dSST.txt', async route => {
          const response = await route.fetch();
          await route.fulfill({ response, body: (await response.text()) + '\n' + updated.endYear + ' 40'.repeat(12) });
        });
        await page.goto('http://127.0.0.1:8000/index.html?embed=1&dataset=arcticvolume');
        await page.waitForFunction(() => window.framingTest?.ready());
        const embedded = await heightState();
        assert.equal(embedded.key, 'arcticvolume');
        assert.ok(Math.abs(embedded.height - updated.years * initial.lineWidth) < 1e-8,
          'A direct embed loads the bundled temperature reference before fitting the dataset');
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(archivedRequests, [], 'Archived models must not be fetched');
      await context.close();
    }
    console.log('Screenshots: ' + output);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
