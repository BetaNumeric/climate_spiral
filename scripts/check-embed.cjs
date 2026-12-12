const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { useLocalThree } = require('./browser-test-hooks.cjs');

const root = new URL(process.env.CLIMATE_TEST_URL || 'http://127.0.0.1:8000/');
const index = new URL('index.html', root);
const output = join(tmpdir(), 'climate-embed');
const hooks = `
window.embedTest = {
  ready: dataset => datasetLoader.current?.key === dataset && totalIndices > 0,
  state: () => ({ layout: layoutMix, color: document.getElementById('colorMode').value,
    view: cameraController.getViewPreset(), isAnimating, current: animationIndex, total: totalIndices,
    annotations: [monthLabelsGroup, yearLabelsGroup, yearIndicatorMesh, tempGridGroup].map(group => group.visible),
    zoom: activeCamera.zoom }),
  pixels() {
    renderer.render(scene, activeCamera);
    const gl = renderer.getContext(), corner = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, corner);
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 120;
    const context = canvas.getContext('2d');
    context.drawImage(renderer.domElement, 0, 0, 160, 120);
    const pixels = context.getImageData(0, 0, 160, 120).data;
    let distinct = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(...corner.map((value, j) => Math.abs(pixels[i + j] - value))) > 20) distinct++;
    }
    return { corner: [...corner], distinct };
  }
};
`;

let fixture = '';
const host = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<!doctype html><meta name="viewport" content="width=device-width">'
        + '<style>body{margin:0;padding:16px;min-height:180vh;background:repeating-linear-gradient(45deg,'
        + '#dbe6ef,#dbe6ef 30px,#eef4f7 30px,#eef4f7 60px)}main{max-width:720px;margin:auto}</style><main>'
        + fixture + '</main>');
});

async function openFrame(page, url, key, full = false) {
    await page.goto(url);
    const element = await page.locator('iframe').elementHandle();
    const frame = await element.contentFrame();
    await frame.waitForFunction(key => window.embedTest?.ready(key), key);
    if (full) {
        assert(await frame.locator('#datasetBtn').isVisible());
        assert(await frame.locator('#settingsBtn').isVisible());
        assert(!await frame.locator('#embedCredit').isVisible());
        return frame;
    }
    assert(!await frame.locator('#embedLoadStatus').isVisible());
    assert(!await frame.locator('#datasetHeader').isVisible());
    assert(!await frame.locator('#buttonGroup').isVisible());
    assert(await frame.locator('#embedSource').getAttribute('href'));
    assert(await frame.evaluate(() => {
        const credit = document.getElementById('embedCredit').getBoundingClientRect();
        const canvas = document.querySelector('#embedViewport canvas').getBoundingClientRect();
        const footer = document.getElementById('bottomWrapper');
        return credit.bottom <= canvas.top && (footer.hidden || canvas.bottom <= footer.getBoundingClientRect().top);
    }), 'embed chrome does not overlap the scene');
    return frame;
}

(async () => {
    await fs.mkdir(output, { recursive: true });
    await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
    const hostUrl = 'http://127.0.0.1:' + host.address().port + '/';
    const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true,
        args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
    try {
        for (const [name, viewport] of Object.entries({ desktop: { width: 1280, height: 800 }, mobile: { width: 360, height: 740 } })) {
            const mobile = name === 'mobile';
            const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
            await context.route(url => url.origin === root.origin && [root.pathname, index.pathname].includes(url.pathname),
                async route => {
                    const response = await route.fetch();
                    await route.fulfill({ response, body: (await response.text()).replace('// --- Configuration ---', hooks + '// --- Configuration ---') });
                });
            await useLocalThree(context);
            await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
            await context.addInitScript(() => {
                Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                    async writeText(code) {
                        if (window.blockCopy) throw new DOMException('Denied', 'NotAllowedError');
                        window.copied = code;
                    }
                } });
            });
            const page = await context.newPage(), errors = [];
            page.on('pageerror', error => errors.push(error.message));

            if (!mobile) {
                await page.goto(index.href);
                await page.waitForFunction(() => window.embedTest?.ready('temperature'));
                await page.locator('#settingsBtn').click();
                await page.locator('#datasetSelect').selectOption('sealevel');
                await page.waitForFunction(() => embedTest.ready('sealevel'));
                await page.locator('label').filter({ has: page.locator('input[name="chartLayout"][value="graph"]') }).click();
                await page.locator('#viewSettings > summary').click();
                await page.locator('#colorMode').selectOption('year');
                await page.locator('#cameraViewSelect').selectOption('front', { force: true });
                await page.waitForFunction(() => embedTest.state().view === 'front');
                await page.locator('#exportSettings > summary').click();
                await page.locator('#shareDatasetBtn').click();
                await page.waitForFunction(() => window.copied?.endsWith('?dataset=sealevel'));
                assert.equal(page.url(), index.href);
                const shared = await context.newPage();
                await shared.goto(await page.evaluate(() => window.copied));
                await shared.waitForFunction(() => window.embedTest?.ready('sealevel'));
                const sharedState = await shared.evaluate(() => embedTest.state());
                assert.equal(sharedState.layout, 0);
                assert.equal(sharedState.view, 'top');
                assert.equal(sharedState.color, 'value');
                assert(await shared.locator('#settingsBtn').isVisible());
                await shared.close();
                await page.locator('#embedSettings > summary').click();
                const editor = page.locator('#embedCode');
                await page.waitForFunction(() => document.getElementById('embedCode').value.includes('width="640"'));
                await page.locator('#embedWidth').fill('600');
                await page.locator('#embedHeight').fill('400');
                for (const id of ['embedTransparent', 'embedControls', 'embedAnnotations']) {
                    await page.locator('label[for="' + id + '"]').click();
                }
                assert(await page.locator('#embedBackground').isDisabled());
                await page.locator('#copyEmbedBtn').click();
                await page.waitForFunction(() => window.copied?.includes('background=transparent'));
                fixture = await page.evaluate(() => window.copied);
                assert.match(fixture, /width="600" height="400"/);
                assert.equal(await page.locator('#embedExportStatus').textContent(), 'Embed code copied.');
                const edited = fixture.replace('Global Sea Level | Climate Spiral', 'Sea level on my site');
                await editor.fill(edited);
                await page.locator('#embedWidth').fill('620');
                assert.equal(await editor.inputValue(), edited);
                await page.locator('#copyEmbedBtn').click();
                await page.waitForFunction(code => window.copied === code, edited);
                await page.locator('#embedWidth').fill('600');
                await page.getByRole('button', { name: 'Update Code' }).click();
                assert.equal(await editor.inputValue(), fixture);
                await page.evaluate(() => { window.blockCopy = true; });
                await page.locator('#copyEmbedBtn').click();
                await page.waitForFunction(() => document.getElementById('embedCode').selectionEnd > 0);
                assert.equal(await editor.inputValue(), fixture);
                const publicFixture = fixture;
                await page.locator('#datasetSelect').selectOption('local');
                await editor.fill(edited);
                await page.getByRole('button', { name: 'Update Code' }).click();
                await page.waitForFunction(() => document.getElementById('embedExportStatus').textContent.includes('country average'));
                assert.equal(await editor.inputValue(), edited);
                await page.locator('#localSearch').fill('Germany');
                await page.locator('#localSearchForm button[type="submit"]').click();
                await page.getByRole('button', { name: 'Germany (country average)' }).click();
                await page.waitForFunction(() => embedTest.ready('local'));
                await page.locator('label').filter({ has: page.locator('input[name="localTemperatureDisplay"][value="temperature"]') }).click();
                await page.locator('#shareDatasetBtn').click();
                const shareField = page.locator('#shareDatasetUrl');
                await shareField.waitFor();
                const shareUrl = new URL(await shareField.inputValue());
                assert.deepEqual(Object.fromEntries(shareUrl.searchParams), {
                    dataset: 'local', country: 'DE', countrySource: 'berkeley-earth'
                });
                const sharedCountry = await context.newPage();
                await sharedCountry.goto(shareUrl.href);
                await sharedCountry.waitForFunction(() => window.embedTest?.ready('local'));
                assert.match(await sharedCountry.locator('#sourceLink').textContent(), /Berkeley Earth BEST-HR/);
                assert.equal((await sharedCountry.evaluate(() => embedTest.state())).color, 'annual');
                assert(await sharedCountry.locator('input[name="localTemperatureDisplay"][value="anomaly"]').isChecked());
                await sharedCountry.close();
                await page.getByRole('button', { name: 'Update Code' }).click();
                fixture = await editor.inputValue();
                assert.match(fixture, /country=DE/);
                assert.match(fixture, /countrySource=berkeley-earth/);
                assert.match(fixture, /display=temperature/);
                await page.locator('#embedMode').selectOption('full');
                const fullFixture = await editor.inputValue();
                assert.match(fullFixture, /embed=full/);
                assert(!await page.locator('#embedControlsRow').isVisible());
                const countryFrame = await openFrame(page, hostUrl, 'local');
                assert.match(await countryFrame.locator('#embedDatasetName').textContent(), /Germany.*Country Temperature/);
                assert.match(await countryFrame.locator('#embedSource').textContent(), /Berkeley Earth BEST-HR/);
                assert.ok((await countryFrame.evaluate(() => embedTest.pixels())).distinct > 100, 'country embed draws the record');

                fixture = fixture.replace('&amp;countrySource=berkeley-earth', '');
                const legacyCountryFrame = await openFrame(page, hostUrl, 'local');
                assert.match(await legacyCountryFrame.locator('#embedSource').textContent(), /CRU-CY/);

                // France normally defaults to CRU, while Germany defaults to Berkeley.
                for (const [html, source] of [
                    [fullFixture.replace('country=DE', 'country=FR'), /Berkeley Earth BEST-HR/],
                    [fullFixture.replace('&amp;countrySource=berkeley-earth', ''), /CRU-CY/]
                ]) {
                    fixture = html;
                    const app = await openFrame(page, hostUrl, 'local', true);
                    assert.match(await app.locator('#sourceLink').textContent(), source);
                    await app.locator('#fetchBtn').evaluate(button => button.click());
                    await app.waitForFunction(() => /Saved|saved for this session/.test(document.getElementById('localStatus').textContent));
                    assert.match(await app.locator('#sourceLink').textContent(), source, 'refresh keeps the embedded source');
                }

                fixture = publicFixture;

                const frame = await openFrame(page, hostUrl, 'sealevel');
                const state = await frame.evaluate(() => embedTest.state());
                assert.equal(state.layout, 1);
                assert.equal(state.view, 'front');
                assert.equal(state.color, 'year');
                assert.equal(state.isAnimating, false);
                assert.equal(state.current, state.total);
                assert(state.annotations.every(visible => !visible));
                assert(!await frame.locator('#bottomWrapper').isVisible());
                const pixels = await frame.evaluate(() => embedTest.pixels());
                assert.deepEqual(pixels.corner, [0, 0, 0, 0]);
                assert(pixels.distinct > 100, 'transparent embed still draws the graph');
                await page.screenshot({ path: join(output, 'desktop-transparent.png') });

                const box = await page.locator('iframe').boundingBox();
                assert.equal(box.width, 600);
                assert.equal(box.height, 400);
                await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                await page.mouse.wheel(0, 180);
                await page.waitForFunction(() => scrollY > 50);
                assert.equal((await frame.evaluate(() => embedTest.state())).zoom, state.zoom);
                await frame.locator('#embedViewport canvas').click();
                await page.mouse.wheel(0, -180);
                await frame.waitForFunction(zoom => embedTest.state().zoom !== zoom, state.zoom);
                await page.keyboard.press('s');
                assert(!await frame.locator('#settingsPanel').isVisible());

                fixture = fullFixture;
                const fullFrame = await openFrame(page, hostUrl, 'local', true);
                const initial = await fullFrame.evaluate(() => embedTest.state());
                assert.equal(initial.layout, 1);
                assert.equal(initial.view, 'front');
                assert.equal(initial.isAnimating, false);
                assert.equal(initial.current, initial.total);
                assert.deepEqual((await fullFrame.evaluate(() => embedTest.pixels())).corner, [0, 0, 0, 0]);
                await fullFrame.locator('#settingsBtn').click();
                assert(await fullFrame.locator('#settingsPanel').isVisible());
                assert.equal(await fullFrame.locator('#localSelected').textContent(), 'Germany (country average)');
                await fullFrame.locator('#exportSettings > summary').click();
                assert(await fullFrame.locator('#videoExportBtn').isVisible());
                await fullFrame.locator('#datasetSelect').selectOption('sealevel');
                await fullFrame.waitForFunction(() => embedTest.ready('sealevel') && embedTest.state().isAnimating);
            } else {
                const url = new URL(root);
                url.search = 'embed=1&dataset=temperature&background=192a3c&play=1';
                fixture = '<iframe loading="lazy" title="Climate Spiral" src="' + url.href.replaceAll('&', '&amp;')
                    + '" style="width: 100%; aspect-ratio: 4 / 3; border: 0;"></iframe>';
                const frame = await openFrame(page, hostUrl, 'temperature');
                await frame.waitForFunction(() => {
                    const { isAnimating, current, total } = embedTest.state();
                    return isAnimating && current > total * 0.1;
                });
                assert(await frame.locator('#playBtn').isVisible());
                await frame.locator('#playBtn').tap();
                assert.equal((await frame.evaluate(() => embedTest.state())).isAnimating, false);
                assert((await frame.evaluate(() => embedTest.state())).annotations.every(Boolean));
                const pixels = await frame.evaluate(() => embedTest.pixels());
                assert.deepEqual(pixels.corner, [25, 42, 60, 255]);
                assert(pixels.distinct > 100, 'opaque embed draws the spiral');
                await page.screenshot({ path: join(output, 'mobile-color.png') });
                fixture = fixture.replace('dataset=temperature', 'dataset=local&amp;station=AJ000037985').replace('play=1', 'play=0');
                const stationFrame = await openFrame(page, hostUrl, 'local');
                assert.match(await stationFrame.locator('#embedDatasetName').textContent(), /Station Anomaly/);
                assert.match(await stationFrame.locator('#embedSource').textContent(), /NOAA/);
                const paused = await stationFrame.evaluate(() => embedTest.state());
                assert.equal(paused.isAnimating, false);
                assert.equal(paused.current, paused.total);
                assert(await stationFrame.locator('#playBtn .playback-triangle').isVisible());
                assert(!await stationFrame.locator('#playBtn .pause-bar').first().isVisible());
                await stationFrame.getByRole('button', { name: 'Play animation' }).tap();
                assert(await stationFrame.locator('#playBtn .pause-bar').first().isVisible());

                await page.goto(new URL('?dataset=local&station=AJ000037985', root).href);
                await page.waitForFunction(() => window.embedTest?.ready('local'));
                assert.match(await page.locator('#sourceLink').textContent(), /NOAA/);
                await page.evaluate(() => {
                    Object.defineProperty(navigator, 'share', { configurable: true,
                        value: async data => { window.shared = data; } });
                });
                await page.locator('#settingsBtn').tap();
                await page.locator('#exportSettings > summary').tap();
                await page.locator('#shareDatasetBtn').tap();
                await page.waitForFunction(() => window.shared?.url === location.href);
            }
            assert.deepEqual(errors, []);
            await context.close();
            console.log(name + ': cross-origin embed, rendering and interactions passed');
        }
    } finally { await browser.close(); host.close(); }
})().catch(error => { console.error(error); host.close(); process.exitCode = 1; });
