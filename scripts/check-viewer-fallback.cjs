const assert = require('node:assert/strict');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { chromium } = require('playwright');

const appUrl = new URL('index.html', process.env.CLIMATE_TEST_URL || 'http://127.0.0.1:8000/');

async function check(browser, options, run) {
    const context = await browser.newContext({ serviceWorkers: 'block', ...options });
    try {
        await context.route(url => url.origin !== appUrl.origin, route => route.abort());
        await run(await context.newPage());
    } finally {
        await context.close();
    }
}

async function expectFallback(page, message, hasPreview = true) {
    const fallback = page.locator('#viewerFallback');
    await fallback.waitFor({ state: 'visible' });
    await page.waitForFunction(message =>
        document.getElementById('viewerFallbackStatus').textContent === message, message);
    assert(!await page.locator('#viewerLoadingBar').isVisible());
    assert(!await fallback.locator('noscript').isVisible());
    if (hasPreview) {
        await page.waitForFunction(() => document.getElementById('viewerFallbackImage').naturalWidth > 0);
        assert(await fallback.locator('img').isVisible());
    } else {
        assert(!await fallback.locator('img').isVisible());
    }
}

(async () => {
    const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true,
        args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
    try {
        const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
        for (const [name, options] of [['desktop', { viewport: { width: 1200, height: 800 } }], ['mobile', mobile]]) {
            await check(browser, options, async page => {
                await page.route('**/icons/**', route => route.abort());
                const requests = [];
                page.on('request', request => requests.push(new URL(request.url())));
                let releaseData;
                const dataGate = new Promise(resolve => { releaseData = resolve; });
                await page.route('**/data/GLB.Ts+dSST.txt', async route => {
                    if (await dataGate) await route.continue();
                });
                const errors = [];
                page.on('pageerror', error => errors.push(error.message));
                page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
                try {
                    const response = await page.goto(appUrl.href, { waitUntil: 'domcontentloaded' });
                    assert(response.ok(), 'Could not serve the application: ' + response.status());
                    await page.locator('#viewerLoadingBar').waitFor({ state: 'visible' });
                    assert(!await page.locator('#viewerFallbackImage').isVisible());
                    assert(!requests.some(url => url.pathname.endsWith('/social-preview.jpg')));
                    if (name === 'mobile') {
                        await page.screenshot({ path: join(tmpdir(), 'climate-loading-mobile.png') });
                    }
                    releaseData(true);
                } finally {
                    releaseData(false);
                }
                await page.locator('#bottomWrapper:not([inert])').waitFor({ timeout: 10000 }).catch(error => {
                    throw new Error(errors.join('\n') || error.message, { cause: error });
                });
                await page.locator('#viewerFallback').waitFor({ state: 'hidden' });
                assert(!requests.some(url => url.origin !== appUrl.origin), 'Startup makes no external requests');
                assert(requests.some(url => url.pathname.endsWith('/InterVariable.woff2')));
                assert.equal(await page.evaluate(async () => (await document.fonts.load('14px Inter'))[0]?.status), 'loaded');
                const modelModules = requests => requests.filter(url => /\/(model-export|GLTFExporter|TextureUtils)\.mjs$/.test(url.pathname));
                assert.equal(modelModules(requests).length, 0, 'GLB modules are not needed for startup');
                await page.evaluate(() => document.getElementById('skipEndBtn').click());
                assert(await page.evaluate(async () => {
                    const canvas = document.querySelector('body > canvas');
                    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
                    await new Promise(resolve => requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); resolve(); }));
                    return new Promise(resolve => requestAnimationFrame(() => {
                        const pixel = new Uint8Array(4), { width, height } = canvas;
                        let lit = 0;
                        for (let x = 1; x < 20; x++) {
                            for (let y = 1; y < 20; y++) {
                                gl.readPixels(Math.floor(x * width / 20), Math.floor(y * height / 20),
                                    1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                                if (pixel[0] + pixel[1] + pixel[2] > 45) lit++;
                            }
                        }
                        resolve(lit > 5);
                    }));
                }), 'The rendered spiral is visible without external assets');
                for (const id of ['settingsBtn', 'infoBtn']) {
                    const button = page.locator('#' + id);
                    const bounds = await button.boundingBox();
                    const icon = await button.locator('svg').boundingBox();
                    assert.equal(icon.width, 14);
                    assert.equal(icon.height, 14);
                    assert(Math.abs(icon.x + icon.width / 2 - bounds.x - bounds.width / 2) < 1);
                    assert(Math.abs(icon.y + icon.height / 2 - bounds.y - bounds.height / 2) < 1);
                }
                await page.screenshot({ path: join(tmpdir(), 'climate-local-viewer-' + name + '.png') });
                if (name === 'desktop') {
                    const pendingDownload = page.waitForEvent('download');
                    await page.locator('#exportBtn').evaluate(button => button.click());
                    const download = await pendingDownload;
                    assert.equal(download.suggestedFilename(), 'climate-spiral.glb');
                    assert.equal(await download.failure(), null);
                    assert.equal(modelModules(requests).length, 3);

                    await page.evaluate(() => {
                        const canvas = document.querySelector('body > canvas');
                        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
                        window.testContext = gl.getExtension('WEBGL_lose_context');
                        window.testContext.loseContext();
                    });
                    await expectFallback(page, '3D view paused while graphics recover.');
                    await page.evaluate(() => window.testContext.restoreContext());
                    await page.locator('#viewerFallback').waitFor({ state: 'hidden' });
                }
            });
        }

        await check(browser, mobile, async page => {
            await page.route('**/vendor/three/three.mjs', route => route.fulfill({ status: 404 }));
            await page.goto(appUrl.href);
            await expectFallback(page, 'Interactive view could not load.');
            await page.screenshot({ path: join(tmpdir(), 'climate-static-preview-mobile.png') });
        });
        await check(browser, mobile, async page => {
            await page.route('**/styles.css', route => route.fulfill({ status: 503 }));
            await page.route('**/vendor/three/three.mjs', route => route.fulfill({ status: 503 }));
            await page.route('**/social-preview.jpg', route => route.fulfill({ status: 503 }));
            await page.goto(appUrl.href);
            await expectFallback(page, 'Interactive view could not load.');
            assert.match(await page.locator('#viewerFallbackImage').getAttribute('src'), /^data:image\/jpeg;base64,/);
            assert.equal(await page.locator('#viewerFallbackCaption').textContent(), 'Global Temperature · Example preview');
            assert(!await page.locator('#settingsBtn').isVisible());
            assert.equal(await page.locator('canvas').count(), 0);
            assert.equal(await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), 'rgb(0, 0, 0)');
        });
        await check(browser, {}, async page => {
            await page.addInitScript(() => {
                const getContext = HTMLCanvasElement.prototype.getContext;
                HTMLCanvasElement.prototype.getContext = function(type, ...args) {
                    return /webgl/i.test(type) ? null : getContext.call(this, type, ...args);
                };
            });
            await page.goto(appUrl.href);
            await expectFallback(page, 'The 3D view requires WebGL.');
        });
        await check(browser, {}, async page => {
            await page.route('**/data/GLB.Ts+dSST.txt', route => route.fulfill({ status: 503 }));
            await page.goto(appUrl.href);
            await expectFallback(page, 'Data unavailable');
            await page.locator('#settingsBtn').click();
            await page.locator('#datasetSelect').selectOption('sealevel');
            await page.locator('#viewerFallback').waitFor({ state: 'hidden' });
        });
        await check(browser, {}, async page => {
            await page.route('**/vendor/three/three.mjs', route => route.abort());
            await page.goto(new URL('?embed=1&dataset=sealevel', appUrl).href);
            await expectFallback(page, 'Interactive view could not load.', false);
        });
        await check(browser, { javaScriptEnabled: false }, async page => {
            await page.goto(appUrl.href);
            await page.locator('#viewerFallback noscript img').waitFor({ state: 'visible' });
            assert(!await page.locator('#viewerLoadingBar').isVisible());
        });
        console.log('Local font, loading indicator, fallback, graphics recovery and on-demand GLB export passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
