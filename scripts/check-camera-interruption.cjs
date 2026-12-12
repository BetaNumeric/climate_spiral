const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');

const output = join(tmpdir(), 'climate-camera-interruption');
mkdirSync(output, { recursive: true });
const hooks = `
window.interruptionTest = {
  ready: () => Boolean(spiralMesh && controls && timelineStops.length),
  prepare() {
    const rows = datasetLoader.current.input.split(/\\r?\\n/);
    const sample = [rows[0], ...rows.filter(row => /^\\s*\\d{4}\\s/.test(row)).slice(-30)].join('\\n');
    document.getElementById('smoothSpiralToggle').checked = false;
    datasetLoader.tryApplyData(sample, datasetLoader.current.source);
    setPlaybackPosition(totalIndices);
    renderer.setPixelRatio(0.75);
    controls.enableDamping = false;
  },
  start(perspective, snap) {
    cameraController.cancelAnimation();
    if (Boolean(activeCamera.isPerspectiveCamera) !== perspective) switchCamera(!perspective);
    layoutTransition = null; layoutMix = 0; applyLayout();
    cameraController.setView('top', { duration: 0 });
    if (snap) {
      const offset = new THREE.Vector3();
      activeCamera.position.copy(controls.target).add(offset.setFromSphericalCoords(200, Math.PI / 2, 0.4));
      controls.update();
      controls.dispatchEvent({ type: 'start' });
      activeCamera.position.copy(controls.target).add(offset.setFromSphericalCoords(200, Math.PI / 2, 0.1));
      controls.update();
      controls.dispatchEvent({ type: 'end' });
    } else {
      if (!perspective) document.querySelector('input[name="yearSpacingMode"][value="manual"]').click();
      setChartLayout('graph');
      cameraController.setView('front', perspective ? {} : { resetSpacing: true, duration: 1500 });
    }
  },
  state: () => ({ moving: cameraController.isAnimating, mix: layoutMix,
    polar: controls.getPolarAngle(), azimuth: controls.getAzimuthalAngle(), zoom: activeCamera.zoom,
    enabled: controls.enabled, index: animationIndex, yearSpacingMode }),
  pixels() {
    renderer.render(scene, activeCamera);
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 160;
    const ctx = canvas.getContext('2d'); ctx.drawImage(renderer.domElement, 0, 0, 240, 160);
    const pixels = ctx.getImageData(0, 0, 240, 160).data;
    let lit = 0;
    for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) lit++;
    return lit;
  }
};
`;

function assertOrientation(actual, expected) {
  assert.ok(Math.abs(actual.polar - expected.polar) < 1e-6, 'The old animation changed the user tilt');
  const yaw = actual.azimuth - expected.azimuth;
  assert.ok(Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw))) < 1e-6, 'The old animation rotated the view back');
  assert.equal(actual.moving, false);
  assert.equal(actual.index, expected.index);
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const [name, viewport] of Object.entries({ desktop: { width: 1280, height: 800 },
      mobile: { width: 390, height: 844 } })) {
      const mobile = name === 'mobile';
      const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const prefix = '/npm/three@0.160.0/';
      await page.route('https://cdn.jsdelivr.net' + prefix + '**', route => route.fulfill({
        path: join(__dirname, '..', 'node_modules', 'three', new URL(route.request().url()).pathname.slice(prefix.length)),
        contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }
      }));
      await page.route('**/index.html', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---', hooks + '// --- Configuration ---') });
      });
      await page.goto('http://127.0.0.1:8000/index.html');
      await page.waitForFunction(() => window.interruptionTest?.ready());
      await page.evaluate(() => interruptionTest.prepare());
      const session = mobile ? await context.newCDPSession(page) : null;
      const state = () => page.evaluate(() => interruptionTest.state());
      for (const perspective of [false, true]) {
        for (const snap of [false, true]) {
          await page.evaluate(({ perspective, snap }) => interruptionTest.start(perspective, snap), { perspective, snap });
          await page.waitForFunction(() => {
            const s = interruptionTest.state();
            return s.moving && s.polar > 0.1;
          }, null, { polling: 'raf' });
          const x = viewport.width * 0.45, y = viewport.height * 0.4;
          if (mobile) {
            const point = { id: 1, x, y, radiusX: 4, radiusY: 4, force: 1 };
            await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
            await session.send('Input.dispatchTouchEvent', { type: 'touchMove',
              touchPoints: [{ ...point, x: x + 65, y: y - 70 }] });
          } else {
            await page.mouse.move(x, y); await page.mouse.down();
            await page.mouse.move(x + 95, y - 80, { steps: 3 });
          }
          const held = await state();
          assert.equal(held.moving, false, 'A real drag must interrupt the running animation');
          assert.equal(held.enabled, true);
          await page.waitForTimeout(500);
          assertOrientation(await state(), held);
          if (!perspective && !snap) assert.equal((await state()).yearSpacingMode, 'manual',
            'Cancelling the reset must leave manual spacing enabled');
          if (mobile) await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          else await page.mouse.up();
          if (!snap) await page.waitForFunction(() => interruptionTest.state().mix === 1);
          await page.waitForTimeout(350);
          assertOrientation(await state(), held);
          assert.ok(await page.evaluate(() => interruptionTest.pixels()) > 200);
          await page.screenshot({ path: join(output, `${name}-${perspective ? 'perspective' : 'ortho'}-${snap ? 'snap' : 'unwrap'}.png`) });
        }
      }
      assert.deepEqual(errors, []);
      await context.close();
      console.log(name + ': native drags interrupt resets and snaps without later camera pullback');
    }
    console.log('Screenshots: ' + output);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
