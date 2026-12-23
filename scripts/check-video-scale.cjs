const assert = require('node:assert/strict');
const { installVideoSessionHook, logBrowserErrors } = require('./browser-test-hooks.cjs');
const { mkdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');

const output = join(tmpdir(), 'climate-video-scale');
const appUrl = new URL('index.html', process.env.CLIMATE_TEST_URL || 'http://127.0.0.1:8000/');
mkdirSync(output, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  try {
    for (const [name, viewport] of Object.entries({
      desktop: { width: 1280, height: 800 },
      mobile: { width: 390, height: 844 },
    })) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      logBrowserErrors(context);
      const page = await context.newPage();
      await installVideoSessionHook(page);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/index.html', async route => {
        const response = await route.fetch();
        const source = await response.text();
        await route.fulfill({ response, body: source.replace('// --- Configuration ---', `
          import { getVideoLayout } from './video-export.mjs';
          window.scaleTest = {
            drawLegend(width, height) {
              const canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;
              const layout = getVideoLayout(width, height, true);
              videoController.drawLegend({ canvas, context: canvas.getContext('2d'), layout });
              return { canvas, layout };
            },
            rings() {
              return tempGridGroup.children.map(ring => ({
                mesh: ring.isMesh, type: ring.geometry.type,
                tube: ring.geometry.parameters.radius,
              }));
            },
            rendererState() {
              return {
                ratio: renderer.getPixelRatio(),
                buffer: renderer.getDrawingBufferSize(new THREE.Vector2()).toArray(),
              };
            },
            setClearColor(color) { renderer.setClearColor(color, 1); },
            getClearColor: () => renderer.getClearColor(new THREE.Color()).getHexString(),
            exportFrame() {
              return videoController.testRecording?.canvas.toDataURL('image/png').split(',')[1] ?? null;
            },
            exportFrameIndex() {
              return videoController.testRecording?.frameIndex ?? 0;
            },
            showLeftGraph() {
              setChartLayout('graph');
              cameraController.setView('left');
            },
            isLeftGraphReady() {
              return layoutMix === 1 && !cameraController.isAnimating
                && Math.abs(controls.getAzimuthalAngle() + Math.PI / 2) < 1e-5;
            },
            zoomGraph(zoom) {
              activeCamera.zoom = zoom;
              activeCamera.updateProjectionMatrix();
              invalidateScene();
            },
            exportZoom() { return activeCamera.zoom; },
            exportFraming() { return { mix: layoutMix, halfHeight: activeCamera.top }; },
            exportBounds() {
              const { layout } = videoController.testRecording;
              const { width, height } = layout.scene;
              const raw = document.createElement('canvas');
              raw.width = width;
              raw.height = height;
              const rawContext = raw.getContext('2d', { willReadFrequently: true });
              renderer.render(scene, activeCamera);
              rawContext.drawImage(renderer.domElement, 0, 0);
              const pixels = rawContext.getImageData(0, 0, width, height).data;
              let left = width, right = 0, top = height, bottom = 0;
              for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                  const i = (y * width + x) * 4;
                  if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 22) continue;
                  left = Math.min(left, x); right = Math.max(right, x);
                  top = Math.min(top, y); bottom = Math.max(bottom, y);
                }
              }
              return { width, height, left, right, top, bottom, unlit: tubeUnlitMix.value };
            },
            exportOverlays() {
              const { canvas, context, layout, datasetTitle } = videoController.testRecording;
              function lit(rect) {
                const pixels = context.getImageData(rect.x, rect.y, rect.width, rect.height).data;
                let count = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                  if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 50) count++;
                }
                return count;
              }
              const { barY, x } = layout.legend;
              return { datasetTitle, titlePixels: lit(layout.title),
                footerPixels: lit({ ...layout.legend, height: Math.round(layout.legend.height * 0.30) }),
                belowBarMarginPixels: lit({ x: 0, y: barY, width: x, height: canvas.height - barY }) };
            },
            seekExportFrame(cameraProgress = 0) {
              const session = videoController.testRecording;
              const { startHoldFrames, drawSteps, turnFrames } = session.framePlan;
              const frame = startHoldFrames + drawSteps + Math.round(turnFrames * cameraProgress) - 1;
              return videoController.captureTestFrame(frame, { skip: true });
            },
          };
          // --- Configuration ---`) });
      });
      await page.goto(appUrl.href);
      await page.waitForFunction(() => window.scaleTest?.rings().length > 0);
      await page.screenshot({ path: join(output, `${name}.png`) });
      assert.deepEqual(errors, []);
      assert.ok((await page.evaluate(() => window.scaleTest.rings()))
        .every(ring => ring.mesh && ring.type === 'TubeGeometry' && ring.tube > 0));

      await page.click('#settingsBtn');
      await page.click('#exportSettings > summary');
      const videoOptions = page.locator('#videoAdvanced');
      const videoSettings = videoOptions.locator('summary');
      const exportButton = page.locator('#videoExportBtn');
      const duration = page.locator('.video-export-row #videoDurationEstimate');
      const preview = videoOptions.getByRole('region', { name: 'Camera path' }).locator('#videoPreviewBtn');
      assert.equal(await videoSettings.textContent(), 'Video settings');
      assert.equal(await videoOptions.getAttribute('open'), null);
      assert.ok(await exportButton.isVisible());
      assert.match(await duration.textContent(), /^\d+:\d{2}\.\d{2}$/);
      assert.equal(await page.locator('#videoResolution').isVisible(), false);
      assert.equal(await preview.isVisible(), false);
      const actionBounds = await exportButton.boundingBox();
      const optionsBounds = await videoSettings.boundingBox();
      const gap = optionsBounds.y - actionBounds.y - actionBounds.height;
      assert.ok(gap >= 0 && gap <= 24, 'Video settings should sit just below the export button');
      assert.ok(await page.locator('.settings-body').evaluate(body => body.scrollWidth <= body.clientWidth));
      await videoSettings.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(output, `${name}-video-settings.png`) });

      if (name === 'desktop') {
        await exportButton.click();
        await page.waitForFunction(() => document.getElementById('videoExportBtn').textContent === 'Cancel export');
        assert.equal(await videoOptions.getAttribute('open'), null);
        await exportButton.click();
        assert.equal(await exportButton.textContent(), 'Export video');
      }

      await videoSettings.click();
      const originalDuration = await duration.textContent();
      await videoOptions.locator('#videoTransition').fill('3');
      assert.notEqual(await duration.textContent(), originalDuration);
      await videoOptions.locator('#videoTransition').fill('2');
      assert.equal(await duration.textContent(), originalDuration);
      await preview.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(output, `${name}-camera-path-settings.png`) });
      await preview.click();
      await page.locator('#videoPreviewBar').waitFor();
      await page.locator('#videoPreviewStop').click();
      assert.ok(await preview.isVisible(), 'Stopping preview returns to the camera path controls');

      if (name === 'desktop') {
        const comparisons = await page.evaluate(() => {
          return [
            ['landscape', 1920, 1080],
            ['portrait', 1080, 1920],
            ['square', 1080, 1080],
          ].map(([preset, width, height]) => {
            const normal = window.scaleTest.drawLegend(width, height);
            const large = window.scaleTest.drawLegend(width * 2, height * 2);
            const reduced = document.createElement('canvas');
            reduced.width = width;
            reduced.height = height;
            reduced.getContext('2d').drawImage(large.canvas, 0, 0, width, height);
            const rect = normal.layout.legend;
            const first = normal.canvas.getContext('2d').getImageData(rect.x, rect.y, rect.width, rect.height).data;
            const second = reduced.getContext('2d').getImageData(rect.x, rect.y, rect.width, rect.height).data;
            let changed = 0;
            for (let index = 0; index < first.length; index += 4) {
              if (Math.max(...[0, 1, 2].map(channel => Math.abs(first[index + channel] - second[index + channel]))) > 30) {
                changed++;
              }
            }
            return {
              preset,
                transparentCorner: first[3] === 0,
              changedFraction: changed / (first.length / 4),
              preview: preset === 'landscape' ? large.canvas.toDataURL('image/png').split(',')[1] : null,
            };
          });
        });
        writeFileSync(join(output, 'legend-4k.png'), Buffer.from(comparisons[0].preview, 'base64'));
        for (const comparison of comparisons) {
          assert.ok(comparison.transparentCorner, `${comparison.preset} legend has no background panel`);
          assert.ok(comparison.changedFraction < 0.02,
            `${comparison.preset} legend diverges after scaling: ${comparison.changedFraction}`);
          console.log(`${comparison.preset} legend difference: ${(comparison.changedFraction * 100).toFixed(2)}%`);
        }

        await page.selectOption('#videoResolution', 'custom');
        await page.fill('#videoWidth', '3840');
        await page.fill('#videoHeight', '2160');
        await page.click('#videoExportBtn');
        await page.waitForFunction(() => window.scaleTest.exportFrameIndex() >= 3, null, { timeout: 60_000 });
        const lastDraw = await page.evaluate(() => window.scaleTest.seekExportFrame());
        await page.waitForFunction(frame => window.scaleTest.exportFrameIndex() >= frame,
          lastDraw, { timeout: 60_000 });
        const frame = await page.evaluate(() => window.scaleTest.exportFrame());
        writeFileSync(join(output, 'video-frame-4k.png'), Buffer.from(frame, 'base64'));
        await page.click('#videoExportBtn');

        await page.selectOption('#videoResolution', 'portrait');
        assert.equal(await page.locator('#videoTitleToggle').isChecked(), false);
        await page.check('#videoTitleToggle');
        const startPortrait = async () => {
          await page.click('#videoExportBtn');
          await page.waitForFunction(() => window.scaleTest.exportFrameIndex() >= 3, null, { timeout: 60_000 });
        };
        const checkPortrait = async (label, progress, { width = 0.1, height = 0.1, allowClipping = false } = {}) => {
          const last = await page.evaluate(position => window.scaleTest.seekExportFrame(position), progress);
          await page.waitForFunction(frame => window.scaleTest.exportFrameIndex() >= frame, last, { timeout: 60_000 });
          const bounds = await page.evaluate(() => window.scaleTest.exportBounds());
          const endOn = label === 'graph-left' || label === 'graph-right';
          assert.ok(endOn ? bounds.unlit > 0.99 : bounds.unlit === 0, label + ' export uses the expected lighting');
          const usedHeight = (bounds.bottom - bounds.top) / bounds.height;
          const usedWidth = (bounds.right - bounds.left) / bounds.width;
          console.log(`Portrait ${label}: ${(usedWidth * 100).toFixed(1)}% width, ${(usedHeight * 100).toFixed(1)}% height`);
          assert.ok(usedHeight > height && usedWidth > width, `portrait ${label} fills the allotted scene`);
          if (!allowClipping) assert.ok(bounds.left > 3 && bounds.right < bounds.width - 4
            && bounds.top > 3 && bounds.bottom < bounds.height - 4, `portrait ${label} stays inside the scene`);
          const portrait = await page.evaluate(() => window.scaleTest.exportFrame());
          writeFileSync(join(output, `video-${label}-portrait.png`), Buffer.from(portrait, 'base64'));
        };
        await page.evaluate(() => window.scaleTest.setClearColor('#192a3c'));
        await startPortrait();
        assert.equal(await page.evaluate(() => window.scaleTest.getClearColor()), '000000');
        await checkPortrait('front', 1, { height: 0.46 });
        const overlays = await page.evaluate(() => window.scaleTest.exportOverlays());
        assert.equal(overlays.datasetTitle, 'Global Temperature');
        assert.ok(overlays.titlePixels > 200 && overlays.footerPixels > 200, 'title and bottom legend should render');
        assert.equal(overlays.belowBarMarginPixels, 0, 'the scene must not reach below the color bar');
        await page.click('#videoExportBtn');
        assert.equal(await page.evaluate(() => window.scaleTest.getClearColor()), '192a3c');
        await page.evaluate(() => window.scaleTest.setClearColor('#000000'));

        const removeSteps = page.locator('#videoViewList [data-action="remove"]');
        while (await removeSteps.count()) await removeSteps.last().click();
        const steps = page.locator('#videoViewList .video-step-view');
        await page.click('#videoAddView');
        await steps.first().selectOption('graph-top');
        await page.click('#videoAddView');
        await steps.last().selectOption('graph-right');
        await startPortrait();
        const overheadFrames = [];
        for (const progress of [0, 0.1, 0.25, 0.4, 0.5]) {
          if (progress === 0.25) await checkPortrait('opening', progress, { allowClipping: true });
          else if (progress === 0.5) await checkPortrait('graph-top', progress, { width: 0.80 });
          else {
            const last = await page.evaluate(position => window.scaleTest.seekExportFrame(position), progress);
            await page.waitForFunction(frame => window.scaleTest.exportFrameIndex() >= frame, last, { timeout: 60_000 });
          }
          overheadFrames.push(await page.evaluate(() => window.scaleTest.exportFraming()));
        }
        const first = overheadFrames[0], last = overheadFrames.at(-1);
        assert.equal(first.mix, 0);
        assert.equal(last.mix, 1);
        for (const { mix, halfHeight } of overheadFrames) {
          const expected = first.halfHeight + (last.halfHeight - first.halfHeight) * mix;
          assert.ok(Math.abs(halfHeight - expected) < 1e-8, 'Overhead framing blends only between the endpoint scales');
        }
        await checkPortrait('graph-tilt', 0.75);
        await checkPortrait('graph-right', 1, { height: 0.83 });
        await page.click('#videoExportBtn');

        await page.selectOption('#videoCamera', 'current');
        while (await removeSteps.count()) await removeSteps.last().click();
        await page.evaluate(() => window.scaleTest.showLeftGraph());
        await page.waitForFunction(() => window.scaleTest.isLeftGraphReady());
        await startPortrait();
        await checkPortrait('graph-left', 0, { height: 0.83 });
        await page.click('#videoExportBtn');

        await page.evaluate(() => window.scaleTest.zoomGraph(1.25));
        await startPortrait();
        assert.equal(await page.evaluate(() => window.scaleTest.exportZoom()), 1.25);
        await page.click('#videoExportBtn');

        const before = await page.evaluate(() => window.scaleTest.rendererState());
        await page.evaluate(() => {
          Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
          window.dispatchEvent(new Event('resize'));
        });
        const after = await page.evaluate(() => window.scaleTest.rendererState());
        assert.equal(after.ratio, 2);
        assert.deepEqual(after.buffer, before.buffer.map(value => value * 2));
      }
      await context.close();
    }
    console.log(`Screenshots: ${output}`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
