const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { logBrowserErrors } = require('./browser-test-hooks.cjs');

const output = join(tmpdir(), 'climate-year-labels');
const appUrl = new URL('index.html', process.env.CLIMATE_TEST_URL || 'http://127.0.0.1:8000/');
mkdirSync(output, { recursive: true });
const hooks = `
window.yearLabelTest = {
  ready: () => Boolean(spiralMesh && timelineStops.length),
  textureSizes() {
    const sizes = root => root.children.map(label => {
      const { width, height } = label.material.map.image;
      return [width, height];
    });
    return { months: sizes(monthLabelsGroup), years: sizes(yearLabelsGroup), values: sizes(tempLabelGroup),
      center: [yearIndicatorTexture.image.width, yearIndicatorTexture.image.height] };
  },
  zoomIn() {
    activeCamera.zoom = 6;
    activeCamera.updateProjectionMatrix();
    drawScene();
  },
  annotations() {
    const result = [];
    for (const root of [tempGridGroup, tempVerticalGroup, tempLabelGroup, monthLabelsGroup, yearLabelsGroup, yearIndicatorMesh]) {
      root.traverse(({ material, renderOrder }) => {
        if (material) result.push([material.depthTest, material.depthWrite, renderOrder]);
      });
    }
    return result;
  },
  referenceOutlines(side = false) {
    const labels = side ? tempVerticalGroup.children.filter(label => label.name === 'vLabel') : tempLabelGroup.children;
    return labels.map(label => {
      const { map } = label.material;
      const canvas = map.image;
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 128 && pixels[i] < 48) dark++;
      }
      const sideCopies = tempVerticalGroup.children.filter(node => node.material.map === map).length;
      return { dark, sideCopies };
    });
  },
  guideOutlines() {
    drawScene();
    return tempVerticalGroup.children.filter(object => object.name !== 'vLabel').map(object => ({
      children: object.children.length, opacity: object.material.opacity,
      color: object.material.color.getHex(), radius: object.geometry.parameters.radiusTop
    }));
  },
  ringOutlines() {
    drawScene();
    return tempGridGroup.children.filter(ring => ring.name === 'ringOutline').map(ring => {
      const guide = tempGridGroup.children.find(node => node !== ring && node.referenceRadius === ring.referenceRadius);
      return { visible: ring.visible, color: ring.material.color.getHex(),
        extraWidth: ring.geometry.parameters.radius - guide.geometry.parameters.radius,
        sameGap: ring.guideGap === guide.guideGap,
        behindLine: ring.renderOrder < guide.renderOrder };
    });
  },
  guideGapAt(mix, azimuth) {
    layoutTransition = null;
    layoutMix = mix;
    applyLayout();
    controls.enableDamping = false;
    const distance = activeCamera.position.distanceTo(controls.target);
    activeCamera.position.copy(controls.target).add(new THREE.Vector3().setFromSphericalCoords(distance, 0.05, azimuth));
    controls.update();
    drawScene();
    const label = tempLabelGroup.children[0];
    const ring = tempGridGroup.children[0];
    const [phase, halfWidth, wrap, visibility] = ring.guideGap.toArray();
    const at = unrollPolar(label.referenceRadius, phase, mix, monthlyLayout);
    return { phase, halfWidth, wrap, visibility, shared: label.guideGap === ring.guideGap,
      error: Math.hypot(label.position.x - layoutFrame.x - at.x, label.position.z - layoutFrame.z - at.z) };
  },
  labelOcclusion(mix) {
    setPlaybackPosition(0);
    this.guideGapAt(mix, 0);
    // Transparent parts of a label must leave the same ring pixels as no label at all.
    const labels = [yearIndicatorMesh, ...tempLabelGroup.children, ...monthLabelsGroup.children, ...yearLabelsGroup.children]
      .filter(label => label.visible);
    for (const label of labels) label.material.opacity = 0;
    this.annotationPixels(true, false);
    for (const label of labels) label.visible = false;
    const missing = this.annotationPixels(false, false);
    for (const label of labels) label.visible = true;
    drawScene();
    return missing;
  },
  annotationPixels(baseline, update = true) {
    if (update) drawScene();
    else renderer.render(scene, activeCamera);
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
    const context = canvas.getContext('2d'); context.drawImage(renderer.domElement, 0, 0, 640, 480);
    const pixels = context.getImageData(0, 0, 640, 480).data;
    if (baseline) { this.baseline = pixels; return; }
    let changed = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(Math.abs(pixels[i] - this.baseline[i]), Math.abs(pixels[i + 1] - this.baseline[i + 1]),
          Math.abs(pixels[i + 2] - this.baseline[i + 2])) > 15) changed++;
    }
    return changed;
  },
  pauseAtEnd() {
    setPlaybackPosition(totalIndices);
    cameraController.setView('top', { duration: 0 });
  },
  rebuild() { updateDataVisualization(undefined, { recenter: false }); },
  load(data, spacing = 0.24) {
    if (isAnimating) toggleAnimation();
    cameraController.cancelAnimation();
    layoutTransition = null;
    layoutMix = 0;
    currentDatasetKey = 'local';
    CONFIG.heightPerYear = spacing;
    createSpiral(data);
    applyLayout();
    setPlaybackPosition(totalIndices);
  },
  view(graph, polar) {
    layoutMix = graph ? 1 : 0;
    applyLayout();
    controls.enableDamping = false;
    activeCamera.position.copy(controls.target).add(new THREE.Vector3().setFromSphericalCoords(120, polar, Math.PI / 2));
    controls.update();
  },
  state(originYear) {
    return {
      labels: yearLabelsGroup.children.map(label => ({
        year: Math.round(originYear + label.position.y / CONFIG.heightPerYear),
        y: label.position.y, opacity: label.material.opacity,
      })),
      dates: timelineStops.map(stop => generatedGeometryData[stop / (CONFIG.radialSegments * 6)].decimalYear),
      gaps: generatedGeometryData.filter(point => point.missing).length,
      finite: spiralMesh.geometry.attributes.position.array.every(Number.isFinite),
    };
  },
  pixels() {
    renderer.render(scene, activeCamera);
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
    const context = canvas.getContext('2d'); context.drawImage(renderer.domElement, 0, 0, 320, 240);
    const pixels = context.getImageData(0, 0, 320, 240).data;
    let lit = 0;
    for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) lit++;
    return lit;
  },
};
`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const [name, viewport] of Object.entries({ desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 } })) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block', isMobile: name === 'mobile', hasTouch: name === 'mobile' });
      logBrowserErrors(context);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => {
        if (message.type() === 'error' && message.text().includes('THREE.WebGLProgram')) errors.push(message.text());
      });
      await page.route('**/index.html', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---', hooks + '// --- Configuration ---') });
      });
      await page.goto(appUrl.href);
      await page.waitForFunction(() => window.yearLabelTest?.ready());
      const sizes = await page.evaluate(() => yearLabelTest.textureSizes());
      for (const labels of [sizes.months, sizes.years, sizes.values]) {
        assert.ok(labels.length > 0);
        labels.forEach(size => assert.deepEqual(size, [1024, 512]));
      }
      assert.deepEqual(sizes.center, [2048, 1024]);
      const front = page.locator('#annotationsInFront');
      const normalLayers = await page.evaluate(() => yearLabelTest.annotations());
      const normalOutlines = await page.evaluate(() => yearLabelTest.referenceOutlines());
      assert.equal(await front.isChecked(), false);
      assert.ok(normalLayers.every(([depthTest, , order]) => depthTest && order === 0));
      assert.ok(normalOutlines.length > 0 && normalOutlines.every(({ dark, sideCopies }) => dark === 0 && sideCopies === 0));
      const normalSideLabels = await page.evaluate(() => yearLabelTest.referenceOutlines(true));
      assert.ok(normalSideLabels.every(({ dark, sideCopies }) => dark === 0 && sideCopies === 2));
      for (const mix of [0.01, 0.3, 0.6]) {
        const missing = await page.evaluate(mix => yearLabelTest.labelOcclusion(mix), mix);
        assert.equal(missing, 0, 'Transparent label pixels must not punch holes in the guides at mix ' + mix);
        await page.screenshot({ path: join(output, name + '-rings-' + mix + '.png') });
      }
      await page.evaluate(() => yearLabelTest.guideGapAt(0, 0));
      await page.evaluate(() => { yearLabelTest.pauseAtEnd(); yearLabelTest.annotationPixels(true); });
      const defaultGuides = await page.evaluate(() => yearLabelTest.guideOutlines());
      assert.ok(defaultGuides.length > 0 && defaultGuides.every(guide => guide.children === 0 && guide.radius === 0.042));
      const defaultRings = await page.evaluate(() => yearLabelTest.ringOutlines());
      assert.ok(defaultRings.length > 0 && defaultRings.every(ring => !ring.visible));
      await page.screenshot({ path: join(output, name + '-annotations-default.png') });
      await page.locator('#settingsBtn').click();
      await page.locator('#viewSettings > summary').click();
      const frontLabel = page.locator('label[for="annotationsInFront"]');
      const showAnnotations = page.locator('label[for="helpersToggle"]');
      await frontLabel.click();
      await showAnnotations.click();
      assert.equal(await frontLabel.isVisible(), false, 'The layering option is hidden without annotations');
      assert.equal(await front.isChecked(), true, 'Hiding annotations preserves the layering choice');
      await showAnnotations.click();
      assert.equal(await frontLabel.isVisible(), true);
      assert.equal(await front.isChecked(), true);
      const foregroundLayers = await page.evaluate(() => yearLabelTest.annotations());
      assert.ok(foregroundLayers.every(([depthTest, depthWrite, order]) => !depthTest && !depthWrite && order > 0));
      const foregroundOutlines = await page.evaluate(() => yearLabelTest.referenceOutlines());
      assert.ok(foregroundOutlines.every(({ dark, sideCopies }) => dark > 100 && sideCopies === 0));
      assert.deepEqual(await page.evaluate(() => yearLabelTest.referenceOutlines(true)), normalSideLabels);
      assert.ok((await page.evaluate(() => yearLabelTest.ringOutlines())).every(ring => ring.visible
        && ring.color === 0 && ring.extraWidth < 0.011 && ring.sameGap && ring.behindLine));
      await page.locator('#settingsBtn').click();
      assert.ok(await page.evaluate(() => yearLabelTest.annotationPixels(false)) > 30, 'Foreground guides should change the rendered spiral');
      await page.screenshot({ path: join(output, name + '-annotations-front.png') });
      for (const azimuth of [0, Math.PI / 4]) {
        for (const mix of [0, 0.3, 0.55, 0.85, 1, 0.55, 0]) {
          const gap = await page.evaluate(({ mix, azimuth }) => yearLabelTest.guideGapAt(mix, azimuth), { mix, azimuth });
          assert.ok(gap.shared && gap.error < 1e-6, 'The ring gap must stay aligned with its label through the morph');
          if (mix === 1) assert.ok(gap.phase + gap.halfWidth < 0 && gap.wrap === 0, 'The straight guide has no gap');
        }
      }
      const seam = await page.evaluate(() => yearLabelTest.guideGapAt(0.3, 0.75 * Math.PI));
      assert.ok(seam.visibility < 0.01, 'The label and gap fade at the opening');
      await page.evaluate(() => yearLabelTest.guideGapAt(0.5, 0.25));
      await page.screenshot({ path: join(output, name + '-reference-gaps-transition.png') });
      await page.evaluate(() => { yearLabelTest.guideGapAt(0, 0); yearLabelTest.pauseAtEnd(); });
      await page.evaluate(() => yearLabelTest.zoomIn());
      await page.screenshot({ path: join(output, name + '-labels-zoomed.png') });
      await page.evaluate(() => yearLabelTest.pauseAtEnd());
      await page.evaluate(() => yearLabelTest.view(false, Math.PI / 2));
      const outlinedGuides = await page.evaluate(() => yearLabelTest.guideOutlines());
      assert.ok(outlinedGuides.every(guide => guide.color === 0x888888 && guide.children === 0 && guide.radius === 0.042));
      assert.ok(outlinedGuides.some(guide => guide.opacity > 0.5));
      await page.screenshot({ path: join(output, name + '-guides-front.png') });
      await page.evaluate(() => yearLabelTest.view(true, Math.PI / 2));
      await page.screenshot({ path: join(output, name + '-guides-unwrapped.png') });
      await page.evaluate(() => { yearLabelTest.view(false, 0.001); yearLabelTest.pauseAtEnd(); });
      assert.ok((await page.evaluate(() => yearLabelTest.guideOutlines())).every(guide => guide.opacity < 0.01));
      const visible = page.locator('#helpersToggle');
      await visible.evaluate(input => input.click());
      assert.equal(await front.isDisabled(), true);
      await visible.evaluate(input => input.click());
      assert.equal(await front.isDisabled(), false);
      assert.equal(await front.isChecked(), true);
      await page.evaluate(() => yearLabelTest.rebuild());
      assert.deepEqual(await page.evaluate(() => yearLabelTest.annotations()), foregroundLayers);
      assert.deepEqual(await page.evaluate(() => yearLabelTest.referenceOutlines()), foregroundOutlines);
      assert.deepEqual(await page.evaluate(() => yearLabelTest.referenceOutlines(true)), normalSideLabels);
      await front.evaluate(input => input.click());
      assert.deepEqual(await page.evaluate(() => yearLabelTest.annotations()), normalLayers);
      assert.deepEqual(await page.evaluate(() => yearLabelTest.referenceOutlines()), normalOutlines);
      assert.ok((await page.evaluate(() => yearLabelTest.guideOutlines())).every(guide => guide.children === 0));
      await page.locator('input[name="yearSpacingMode"][value="manual"]').evaluate(input => input.click());
      for (const [years, expected] of [
        [[1829, 1838, 1855, 2025], Array.from({ length: 21 }, (_, i) => 1830 + i * 10)],
        [[1900, 1920], [1900, 1910, 1920, 1930]],
        [[2015], [2020]],
        [[2000], [2000, 2010]],
      ]) {
        const data = years.map(year => ({ year, anomalies: [0, 0.2], fractions: [0, 1 / 12] }));
        const dates = data.flatMap(entry => entry.fractions.map(fraction => entry.year + fraction));
        for (const spacing of [0.24, 0.4]) {
          await page.evaluate(([data, spacing]) => yearLabelTest.load(data, spacing), [data, spacing]);
          for (const graph of [false, true]) {
            await page.evaluate(graph => yearLabelTest.view(graph, Math.PI / 2), graph);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const state = await page.evaluate(origin => yearLabelTest.state(origin), years[0]);
            assert.deepEqual(state.labels.map(label => label.year), expected);
            state.labels.forEach(label => {
              assert.ok(Math.abs(label.y - (label.year - years[0]) * spacing) < 1e-8);
              assert.ok(label.opacity > 0.99, 'Gap labels stay visible in the side view');
            });
            assert.deepEqual(state.dates, dates, 'Axis labels must not introduce observations');
            assert.ok(state.finite);
            if (years.length > 1) assert.ok(state.gaps > 0, 'Missing observations remain gaps');
            if (years[0] === 1829 && spacing === 0.24) {
              assert.ok(await page.evaluate(() => yearLabelTest.pixels()) > 100, 'The gapped record must render visibly');
              await page.screenshot({ path: join(output, name + (graph ? '-unwrapped' : '-spiral') + '.png') });
            }
          }
          await page.evaluate(() => yearLabelTest.view(true, 0.001));
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const top = await page.evaluate(origin => yearLabelTest.state(origin), years[0]);
          assert.ok(top.labels.every(label => label.opacity < 0.01), 'Gap labels retain the existing top-view fading');
        }
      }
      assert.deepEqual(errors, []);
      await context.close();
      console.log(name + ': decade labels span gaps in both layouts without changing observations, spacing, or fading');
    }
    console.log('Screenshots: ' + output);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
