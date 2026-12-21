const assert = require('node:assert/strict');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { logBrowserErrors } = require('./browser-test-hooks.cjs');

const output = join(tmpdir(), process.argv[2] || 'climate-tube-continuity');
const appUrl = new URL('index.html', process.env.CLIMATE_TEST_URL || 'http://127.0.0.1:8000/');
mkdirSync(output, { recursive: true });

const hooks = `
  window.tubeTest = {
    ready: () => Boolean(spiralMesh && timelineStops.length),
    async fingerprints() {
      const morph = spiralMesh.geometry.layoutMorph;
      const arrays = { source: morph.source, target: morph.target, sourceNormals: morph.sourceNormals,
        targetNormals: morph.targetNormals, sourceIndex: morph.sourceIndex, targetIndex: morph.targetIndex,
        colors: spiralMesh.geometry.attributes.color.array };
      const result = {};
      for (const [name, array] of Object.entries(arrays)) {
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', array));
        result[name] = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
      }
      return result;
    },
    pause() { if (isAnimating) toggleAnimation(); setPlaybackPosition(totalIndices); },
    exportModel() { exportGLTF(); },
    synthetic() {
      const points = [new THREE.Vector3(1, 0, -2), new THREE.Vector3(2, 1, -1),
        new THREE.Vector3(2, 2, 1), new THREE.Vector3(1, 3, 2)];
      const sources = [0, 1, 1, 2, 3, 3];
      const colors = points.map(() => new THREE.Color('white'));
      const reference = spiralGeometry.createDataTubeGeometry(points, colors, 0.12, 8);
      const duplicated = spiralGeometry.createDataTubeGeometry(sources.map(i => points[i]), sources.map(i => colors[i]), 0.12, 8);
      const errors = {};
      for (const name of ['position', 'normal']) {
        errors[name] = 0;
        for (let i = 0; i < sources.length * 8 + 2; i++) {
          const source = i < sources.length * 8 ? sources[Math.floor(i / 8)] * 8 + i % 8
            : points.length * 8 + i - sources.length * 8;
          for (let axis = 0; axis < 3; axis++) {
            errors[name] = Math.max(errors[name], Math.abs(duplicated.attributes[name].array[i * 3 + axis]
              - reference.attributes[name].array[source * 3 + axis]));
          }
        }
      }
      const flat = spiralGeometry.createDataTubeGeometry(sources.map(i => points[i]), sources.map(i => colors[i]), 0.12, 8,
        sources.map((i, index) => ({ decimalYear: 2000 + i / 12, stripYear: index < 2 ? 2000 : 2001 })), true);
      const gap = spiralGeometry.createDataTubeGeometry(sources.map(i => points[i]), sources.map(i => colors[i]), 0.12, 8,
        sources.map((i, index) => ({ decimalYear: 2000 + i / 12, missing: index === 2 })));
      // A yearly opening or missing month must still use separate rings, even at coincident positions.
      errors.flatSplit = flat.index.array.includes(2 * 8);
      errors.gapSplit = gap.index.array.includes(2 * 8);
      for (const geometry of [reference, duplicated, flat, gap]) geometry.dispose();
      return errors;
    },
    inspect() {
      const geometry = spiralMesh.geometry, morph = geometry.layoutMorph, radial = CONFIG.radialSegments;
      let joins = 0, positionError = 0, normalError = 0, unwelded = 0;
      const used = new Set(morph.sourceIndex);
      for (let i = 1; i < generatedGeometryData.length; i++) {
        const a = generatedGeometryData[i - 1], b = generatedGeometryData[i];
        if (a.decimalYear !== b.decimalYear || a.stripYear === b.stripYear || a.spiralMissing || b.spiralMissing) continue;
        joins++;
        for (let j = 0; j < radial; j++) {
          const vertex = i * radial + j;
          if (used.has(vertex)) unwelded++;
          for (let axis = 0; axis < 3; axis++) {
            const offset = vertex * 3 + axis;
            positionError = Math.max(positionError, Math.abs(morph.source[offset] - morph.source[offset - radial * 3]));
            normalError = Math.max(normalError, Math.abs(morph.sourceNormals[offset] - morph.sourceNormals[offset - radial * 3]));
          }
        }
      }
      return { joins, positionError, normalError, unwelded,
        finite: geometry.attributes.position.array.every(Number.isFinite) && geometry.attributes.normal.array.every(Number.isFinite),
        sourceRestored: geometry.attributes.position.array.every((v, i) => v === morph.source[i])
          && geometry.attributes.normal.array.every((v, i) => v === morph.sourceNormals[i])
          && geometry.index.array.every((v, i) => v === morph.sourceIndex[i]) };
    },
    morph(mix) { layoutTransition = null; layoutMix = mix; applyLayout(); },
    shape(smooth, thickness) {
      document.getElementById('smoothSpiralToggle').checked = smooth;
      const toggle = document.getElementById('tubeToggle'); toggle.checked = thickness !== 0;
      toggle.dispatchEvent(new Event('change'));
      const input = document.getElementById('thicknessSlider'); input.value = thickness || 1;
      input.dispatchEvent(new Event('input'));
      setPlaybackPosition(totalIndices);
    },
    view(close, view = 'top', first = false) {
      cameraController.setView(view, { duration: 0 });
      controls.enableDamping = false;
      if (close) {
        const point = (first ? generatedGeometryData[0] : generatedGeometryData.find(p => p.decimalYear === 1950)).point;
        const offset = activeCamera.position.clone().sub(controls.target);
        controls.target.copy(point);
        activeCamera.position.copy(point).add(offset);
        activeCamera.zoom = 10;
        activeCamera.updateProjectionMatrix();
        controls.update();
      }
    },
    sideLighting(azimuth, polar = 90) {
      const distance = activeCamera.position.distanceTo(controls.target);
      activeCamera.position.setFromSphericalCoords(distance,
        THREE.MathUtils.degToRad(polar), THREE.MathUtils.degToRad(azimuth)).add(controls.target);
      controls.update();
      drawScene();
      return tubeUnlitMix.value;
    },
    capLighting() {
      drawScene();
      const testScene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, activeCamera.aspect, 0.1, 10);
      const points = [-1, 1].map(x => new THREE.Vector3(x, 0, 0));
      const colors = points.map(() => new THREE.Color('#496576'));
      const geometry = spiralGeometry.createDataTubeGeometry(points, colors, 0.4, 12, null, true);
      const bodyMaterial = spiralMesh.material;
      const glossy = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: bodyMaterial.roughness });
      const mesh = new THREE.Mesh(geometry, glossy);
      const light = new THREE.DirectionalLight(0xffffff, 1.5);
      testScene.add(mesh, light, new THREE.AmbientLight(0xffffff, 0.6));
      const readPixel = material => {
        mesh.material = material;
        renderer.render(testScene, camera);
        const gl = renderer.getContext(), pixel = new Uint8Array(4);
        gl.readPixels(Math.floor(gl.drawingBufferWidth / 2), Math.floor(gl.drawingBufferHeight / 2),
          1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return Array.from(pixel);
      };
      const compare = (x, z) => {
        camera.position.set(x, 0, z);
        light.position.copy(camera.position);
        camera.lookAt(0, 0, 0);
        return { glossy: readPixel(glossy), matte: readPixel(bodyMaterial) };
      };
      const cap = compare(3, 0), wall = compare(0, 3);
      geometry.dispose();
      glossy.dispose();
      renderer.render(scene, activeCamera);
      return { cap, wall };
    },
    pixels() {
      renderer.render(scene, activeCamera);
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
      const ctx = canvas.getContext('2d'); ctx.drawImage(renderer.domElement, 0, 0, 320, 240);
      const data = ctx.getImageData(0, 0, 320, 240).data;
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) > 20) lit++;
      return lit;
    },
  };
`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const [name, viewport] of Object.entries({ desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 } })) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: name === 'mobile' ? 2 : 1, serviceWorkers: 'block' });
      logBrowserErrors(context);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route(url => url.origin === appUrl.origin && url.pathname === appUrl.pathname, async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---', hooks + '// --- Configuration ---') });
      });
      await page.goto(appUrl.href);
      await page.waitForFunction(() => window.tubeTest?.ready());
      await page.evaluate(() => tubeTest.pause());
      const original = await page.evaluate(() => tubeTest.inspect());
      const fingerprints = await page.evaluate(() => tubeTest.fingerprints());
      console.log(name, original);
      await page.evaluate(() => tubeTest.view(true));
      await page.screenshot({ path: join(output, name + '-close.png') });
      assert.ok(await page.evaluate(() => tubeTest.pixels()) > 300);
      const synthetic = await page.evaluate(() => tubeTest.synthetic());
      console.log('Compared with an uninterrupted tube:', synthetic);
      assert.ok(synthetic.position < 1e-6 && synthetic.normal < 1e-6, 'Duplicating a boundary must not alter the tube surface');
      assert.ok(synthetic.flatSplit && synthetic.gapSplit);
      writeFileSync(join(output, name + '.json'), JSON.stringify({ original, synthetic, fingerprints }, null, 2));
      assert.ok(original.joins > 100);
      assert.equal(original.positionError, 0);
      assert.equal(original.normalError, 0);
      assert.equal(original.unwelded, 0);
      for (const smooth of [true, false]) {
        for (const thickness of [1.5, 0, 1]) {
          await page.evaluate(({ smooth, thickness }) => tubeTest.shape(smooth, thickness), { smooth, thickness });
          for (const mix of [0.001, 0.5, 1, 0]) {
            await page.evaluate(value => tubeTest.morph(value), mix);
            const result = await page.evaluate(() => tubeTest.inspect());
            assert.ok(result.finite);
            assert.equal(result.normalError, 0);
            assert.equal(result.positionError, 0);
            assert.equal(result.unwelded, 0);
            if (mix === 0) assert.ok(result.sourceRestored);
          }
        }
      }
      await page.evaluate(() => { tubeTest.shape(true, 1); tubeTest.view(false); });
      await page.screenshot({ path: join(output, name + '-spiral.png') });
      assert.ok(await page.evaluate(() => tubeTest.pixels()) > 500);
      assert.equal(await page.evaluate(() => tubeTest.sideLighting(90)), 0, 'Wrapped tubes stay lit');
      await page.evaluate(() => tubeTest.view(false));
      await page.evaluate(() => tubeTest.morph(1));
      await page.screenshot({ path: join(output, name + '-unwrapped.png') });
      assert.ok(await page.evaluate(() => tubeTest.pixels()) > 500);
      const { cap, wall } = await page.evaluate(() => tubeTest.capLighting());
      console.log(name, 'cap lighting', cap, 'tube wall lighting', wall);
      assert.ok(cap.matte[2] > 30 && cap.matte[2] < cap.glossy[2] - 10, 'The caps should remain visible without a hotspot');
      assert.deepEqual(wall.matte, wall.glossy, 'Matte cap shading should not change the tube wall material');
      for (const sign of [-1, 1]) {
        const view = sign === 1 ? 'right' : 'left';
        const fade = await page.evaluate(sign => [
          tubeTest.sideLighting(60 * sign), tubeTest.sideLighting(77.5 * sign),
          tubeTest.sideLighting(90 * sign, 77.5), tubeTest.sideLighting(90 * sign, 10),
        ], sign);
        assert.deepEqual(fade.map(value => Math.round(value * 100)), [0, 50, 50, 0]);
        await page.evaluate(view => tubeTest.view(true, view), view);
        const flat = await page.evaluate(() => tubeTest.capLighting());
        for (const surface of [flat.cap, flat.wall]) {
          assert.ok([73, 101, 118].every((channel, i) => Math.abs(surface.matte[i] - channel) <= 1),
            view + ' view should show the original #496576 on the caps and walls');
        }
        await page.screenshot({ path: join(output, name + '-unwrapped-' + view + '-close.png') });
      }
      if (name === 'desktop') {
        const download = page.waitForEvent('download');
        await page.evaluate(() => tubeTest.exportModel());
        const glb = readFileSync(await (await download).path());
        const gltf = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
        const primitives = gltf.meshes[0].primitives;
        assert.equal(primitives.length, 2);
        assert.ok(primitives.every(p => !p.extras?.originalColorArray && !p.extras?.lastTailRange));
        const [body, caps] = primitives.map(p => gltf.materials[p.material].pbrMetallicRoughness);
        assert.equal(body.roughnessFactor, 0.3);
        assert.equal(caps.roughnessFactor ?? 1, 1);
        assert.ok(caps.baseColorFactor[0] < 1);
        assert.ok(primitives.every(p => !('_CAPMASK' in p.attributes)));
      }
      for (const dataset of name === 'desktop' ? ['arcticvolume', 'arctic', 'antarctic'] : ['arcticvolume']) {
        await page.goto(new URL('?dataset=' + dataset, appUrl).href);
        await page.waitForFunction(() => window.tubeTest?.ready());
        assert.equal(await page.locator('#smoothSpiralToggle').isChecked(), true);
        await page.evaluate(() => { tubeTest.pause(); tubeTest.view(true, 'top', true); });
        await page.screenshot({ path: join(output, name + '-' + dataset + '-start.png') });
        assert.ok(await page.evaluate(() => tubeTest.pixels()) > 300, dataset + ' start must be visible');
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('Screenshots: ' + output);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
