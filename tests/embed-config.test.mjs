import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEmbedCode, buildShareUrl, getEmbedLocationName, readEmbedConfig, readSharedDataset } from '../embed-config.mjs';

test('only explicit embed links enable embed mode', () => {
    assert.equal(readEmbedConfig('?dataset=ocean&controls=0'), null);
    assert.equal(readEmbedConfig('?embed=0&dataset=ocean'), null);
    assert.deepEqual(readEmbedConfig('?embed=1'), {
        mode: 'spiral', dataset: 'temperature', layout: 'spiral', view: 'top', color: 'value',
        lineColor: '#d7e3ea', background: '#050505', play: false, controls: true, annotations: true
    });
});

test('share links retain the dataset variant without preserving view settings or the current URL query', () => {
    const url = buildShareUrl('https://example.test/spiral/index.html?embed=1&play=0#settings', {
        dataset: 'temperaturesouth', layout: 'graph', view: 'front', play: false
    });
    assert.equal(url, 'https://example.test/spiral/?dataset=temperaturesouth');
    assert.deepEqual(readSharedDataset(new URL(url).search), { dataset: 'temperaturesouth' });
    assert.equal(readEmbedConfig(new URL(url).search), null);
    assert.equal(readSharedDataset('?dataset=missing'), null);
});

test('local share links carry public references only', () => {
    for (const reference of [{ country: 'FR', countrySource: 'berkeley-earth' }, { country: 'DE' }, { station: 'AJ000037985' }]) {
        const url = new URL(buildShareUrl('https://example.test/', {
            dataset: 'local', ...reference, latitude: 50, longitude: 8, display: 'temperature', color: 'single'
        }));
        assert.deepEqual(Object.fromEntries(url.searchParams), { dataset: 'local', ...reference });
        assert.deepEqual(readSharedDataset(url.search), { dataset: 'local', local: reference });
    }
    for (const search of ['?dataset=local', '?dataset=local&lat=3&lon=5',
        '?dataset=local&country=DE&station=AJ000037985', '?dataset=local&station=..%2Finvalid']) {
        assert.equal(readSharedDataset(search), null);
    }
    assert.throws(() => buildShareUrl('https://example.test/', { dataset: 'local', latitude: 5, longitude: 6 }), /public dataset/);
});

test('an embed accepts bundled variants and validated background and display options', () => {
    assert.deepEqual(readEmbedConfig('?embed=1&dataset=temperaturesouth&layout=graph&view=back&color=single'
        + '&lineColor=22AABB&background=%23AABB00&play=1&controls=0&annotations=0'), {
        mode: 'spiral', dataset: 'temperaturesouth', layout: 'graph', view: 'back', color: 'single',
        lineColor: '#22aabb', background: '#aabb00', play: true, controls: false, annotations: false
    });
    assert.equal(readEmbedConfig('?embed=1&background=transparent').background, 'transparent');
});

test('sea ice embeds retain their individual dataset keys and use the shorter volume title', () => {
    for (const [dataset, title] of [
        ['arcticvolume', 'Arctic Sea Ice Volume'], ['arctic', 'Arctic Sea Ice Extent'], ['antarctic', 'Antarctic Sea Ice Extent']
    ]) {
        assert.equal(readEmbedConfig(`?embed=1&dataset=${dataset}`).dataset, dataset);
        assert.ok(buildEmbedCode('https://example.test/', { dataset }).includes(`title="${title} | Climate Spiral"`));
    }
});

test('unavailable choices and malformed parameters fall back to safe defaults', () => {
    const parsed = readEmbedConfig('?embed=1&dataset=local&layout=grid&view=constructor&color=sample'
        + '&background=red%3Bdisplay%3Anone&play=true&controls=false&annotations=7&lineColor=123&source=other');
    assert.deepEqual(parsed, readEmbedConfig('?embed=1'));
    assert.equal(readEmbedConfig('?embed=1&dataset=era5daily&color=annual').color, 'value');
    assert.equal(readEmbedConfig('?embed=1&dataset=era5daily&color=seasonal').color, 'value');
});

test('generated markup is responsive and round-trips the options without the URL query or fragment', () => {
    const options = { mode: 'spiral', dataset: 'sealevel', layout: 'graph', view: 'right', color: 'single', lineColor: '#cba135',
        background: 'transparent', annotations: false, controls: true, play: true };
    const code = buildEmbedCode('https://example.test/spiral/index.html?unused=test#settings', options);
    assert.match(code, /title="Global Sea Level \| Climate Spiral"/);
    assert.match(code, /width="640" height="480"/);
    assert.match(code, /max-width: 640px; height: auto; aspect-ratio: 640 \/ 480/);
    assert.match(code, /\?embed=1&amp;dataset=sealevel/);
    const url = new URL(code.match(/src="([^"]+)"/)[1].replaceAll('&amp;', '&'));
    assert.equal(url.pathname, '/spiral/');
    assert.equal(url.hash, '');
    assert.equal(url.searchParams.has('unused'), false);
    assert.deepEqual(readEmbedConfig(url.search), options);
    assert.throws(() => buildEmbedCode(url, { dataset: 'local' }), /public dataset/);
});

test('full app embeds keep playback controls and accept the same startup options', () => {
    const options = { mode: 'full', dataset: 'local', country: 'DE', view: 'front', background: 'transparent', controls: false };
    const code = buildEmbedCode('https://example.test/', options);
    const url = new URL(code.match(/src="([^"]+)"/)[1].replaceAll('&amp;', '&'));
    assert.equal(url.searchParams.get('embed'), 'full');
    assert.equal(url.searchParams.has('controls'), false);
    assert.equal(readEmbedConfig(url.search).local.country, 'DE');
    assert.equal(readEmbedConfig(url.search).background, 'transparent');
    assert.equal(readEmbedConfig(url.search).view, 'front');
    assert.equal(readEmbedConfig('?embed=full&controls=0').controls, true);
});

test('custom dimensions set a responsive size without changing the app URL', () => {
    const url = 'https://example.test/spiral/';
    const options = { dataset: 'temperature', width: 720, height: 405 };
    const code = buildEmbedCode(url, options);
    assert.match(code, /width="720" height="405"/);
    assert.match(code, /max-width: 720px; height: auto; aspect-ratio: 720 \/ 405/);
    assert.doesNotMatch(code, /[?;&](width|height)=/);
    assert.throws(() => buildEmbedCode(url, { ...options, width: 0 }), /whole pixel dimensions/);
    assert.throws(() => buildEmbedCode(url, { ...options, height: 480.5 }), /whole pixel dimensions/);
});

test('local embeds carry only a public record ID and display mode', () => {
    const root = 'https://example.test/';
    for (const reference of [{ country: 'DE' }, { station: 'AJ000037985' }]) {
        const code = buildEmbedCode(root, { dataset: 'local', ...reference, display: 'temperature',
            locationName: 'Local "record"', latitude: 50, longitude: 8 });
        const url = new URL(code.match(/src="([^"]+)"/)[1].replaceAll('&amp;', '&'));
        assert.deepEqual(readEmbedConfig(url.search).local, { ...reference, display: 'temperature' });
        assert(!url.searchParams.has('latitude') && !url.searchParams.has('longitude'));
        assert.match(code, /Local &quot;record&quot;/);
    }
    assert(!readEmbedConfig('?embed=1&dataset=local&country=DE&station=AJ000037985').local);
    assert(!readEmbedConfig('?embed=1&dataset=local&station=..%2Finvalid').local);
});

test('country embeds can pin Berkeley Earth without changing legacy URLs or station embeds', () => {
    const options = { dataset: 'local', country: 'DK', countrySource: 'berkeley-earth' };
    const code = buildEmbedCode('https://example.test/', options);
    const url = new URL(code.match(/src="([^"]+)"/)[1].replaceAll('&amp;', '&'));
    assert.deepEqual(readEmbedConfig(url.search).local, { country: 'DK', countrySource: 'berkeley-earth', display: 'anomaly' });
    assert.deepEqual(readEmbedConfig('?embed=1&dataset=local&country=DK').local, { country: 'DK', display: 'anomaly' });
    assert(!readEmbedConfig('?embed=1&dataset=local&country=DK&countrySource=invalid').local.countrySource);
    assert(!readEmbedConfig('?embed=1&dataset=local&station=AJ000037985&countrySource=berkeley-earth').local.countrySource);
    assert.equal(getEmbedLocationName({ country: { name: 'Denmark' }, scope: 'includes Greenland',
        location: { name: 'Denmark (includes Greenland)' } }), 'Denmark (includes Greenland)');
});
