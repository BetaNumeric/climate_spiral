import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const root = 'https://example.com/climate_spiral/';
const worker = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
const oldKey = 'climate-spiral-old';
const urlOf = request => typeof request === 'string' ? request : request.url;

function harness({ unavailable } = {}) {
    const listeners = new Map(), requests = [], lifecycle = [];
    const stores = new Map([[oldKey, new Map([[root + 'index.html', new Response('Old app shell')]])], ['another-app', new Map()]]);
    let responseText = 'Installed version', status = 200, offline = false;
    const network = async request => {
        requests.push(request.url);
        if (offline) throw new Error('Offline');
        return new Response(responseText, { status: request.url === unavailable ? 503 : status });
    };
    const fetchForCache = async request => {
        const response = await network(request);
        if (!response.ok) throw new TypeError('Could not cache ' + request.url);
        return [request.url, response];
    };
    runInNewContext(worker, {
        URL, Request, fetch: network,
        self: {
            location: new URL(root + 'service-worker.js'),
            addEventListener: (type, handler) => listeners.set(type, handler),
            skipWaiting: async () => { lifecycle.push('waiting skipped'); },
            clients: { claim: async () => { lifecycle.push('clients claimed'); } }
        },
        caches: {
            open: async key => {
                if (!stores.has(key)) stores.set(key, new Map());
                const store = stores.get(key);
                return {
                    addAll: async items => {
                        for (const [url, response] of await Promise.all(items.map(fetchForCache))) store.set(url, response);
                    },
                    add: async request => store.set(...await fetchForCache(request)),
                    put: async (request, response) => store.set(urlOf(request), response),
                    match: async request => store.get(urlOf(request))?.clone()
                };
            },
            keys: async () => [...stores.keys()],
            delete: async key => stores.delete(key)
        }
    });
    function dispatch(type, request) {
        let completion;
        const settle = promise => { completion = promise; };
        listeners.get(type)({ request, waitUntil: settle, respondWith: settle });
        return completion;
    }
    return { stores, lifecycle, requests, dispatch,
        response: (value, code = 200) => { responseText = value; status = code; }, offline: () => { offline = true; } };
}

test('a successful install caches active dependencies and only clears older app caches', async () => {
    const { stores, lifecycle, requests, dispatch } = harness();
    await dispatch('install');
    assert.equal(requests.filter(url => url.startsWith(root + 'data/')).length, 15);
    for (const asset of ['data/NH.Ts+dSST.txt', 'data/SH.Ts+dSST.txt', 'data/country-temperature/catalog.json',
        'data/country-temperature/berkeley-earth/catalog.json',
        'data/piomas-monthly.txt', 'data/ocean-ph.json', 'data/era5-temperature.json', 'data/sea-ice-north.json',
        'data/sea-ice-south.json', 'datasets.mjs', 'dataset-loader.mjs', 'dataset-picker.mjs',
        'auto-hide-controls.mjs', 'embed-config.mjs', 'gistemp-data.mjs', 'era5-data.mjs', 'svg-export.mjs',
        'social-preview.jpg', 'vendor/three/three.mjs', 'vendor/inter/InterVariable.woff2']) {
        assert(requests.includes(root + asset), asset);
    }
    assert(requests.every(url => url.startsWith(root)), 'Offline installation needs no CDN');
    assert(!requests.some(url => /model-export\.mjs|GLTFExporter\.mjs|TextureUtils\.mjs/.test(url)),
        'The model exporter is fetched on demand');
    assert(!requests.some(url => /data\/country-temperature\/(?:berkeley-earth\/)?[A-Z]{2}\.json$/.test(url)), 'Country records are cached on demand');
    assert(requests.every(url => !/oras5|giomas|enso|Rnino34|\/archive\//i.test(url)));
    await dispatch('activate');
    assert(!stores.has(oldKey));
    assert(stores.has('another-app'));
    assert.equal(stores.size, 2);
    assert.deepEqual(lifecycle, ['waiting skipped', 'clients claimed']);
});

test('a missing required application asset prevents takeover', async () => {
    const { stores, lifecycle, dispatch } = harness({ unavailable: root + 'spiral-geometry.mjs' });
    await assert.rejects(dispatch('install'), /spiral-geometry/);
    assert.deepEqual(lifecycle, []);
    assert.equal(await stores.get(oldKey).get(root + 'index.html').text(), 'Old app shell');
});

test('optional data failure does not block install or mix network HTML with installed modules', async () => {
    const { lifecycle, requests, dispatch, response } = harness({ unavailable: root + 'data/ocean-temperature.json' });
    await dispatch('install');
    await dispatch('activate');
    assert.deepEqual(lifecycle, ['waiting skipped', 'clients claimed']);
    const count = requests.length;
    response('New version on the server');
    for (const url of [root, root + 'index.html?reload=1']) {
        assert.equal(await (await dispatch('fetch', { url, method: 'GET', mode: 'navigate' })).text(), 'Installed version');
    }
    assert.equal(requests.length, count);
});

test('bundled data is refreshed online and the newer copy remains available offline', async () => {
    const { dispatch, response, offline } = harness();
    await dispatch('install');
    const request = new Request(root + 'data/GLB.Ts+dSST.txt');
    response('Updated monthly data');
    assert.equal(await (await dispatch('fetch', request)).text(), 'Updated monthly data');
    offline();
    assert.equal(await (await dispatch('fetch', request)).text(), 'Updated monthly data');
});

test('temporary errors use the last saved dataset, without masking missing files or uncached errors', async () => {
    const { dispatch, response } = harness();
    await dispatch('install');
    const request = new Request(root + 'data/GLB.Ts+dSST.txt');
    for (const status of [408, 429, 500, 503, 504]) {
        response('Try later', status);
        assert.equal(await (await dispatch('fetch', request)).text(), 'Installed version');
        assert.equal((await dispatch('fetch', new Request(root + 'data/weather-stations/not-cached.json'))).status, status);
    }
    response('Not found', 404);
    assert.equal((await dispatch('fetch', request)).status, 404);
    response('Recovered');
    assert.equal(await (await dispatch('fetch', request)).text(), 'Recovered');
});
