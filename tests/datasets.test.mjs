import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DATASET_CONFIG, getDatasetByKey, getDatasetPresentation, hasRenderableData, hasUsableData, parseDatasetData } from '../datasets.mjs';
import { isGistempTable, parseGISSData } from '../gistemp-data.mjs';
import { parseEra5Data, parseEra5DailyData } from '../era5-data.mjs';
import { parseCO2MonthlyData } from '../co2-data.mjs';
import { parseTemperatureData, getTemperatureDataUrl } from '../temperature-data.mjs';
import { parseSeaIceData } from '../sea-ice-data.mjs';
import { parseSeaIceVolumeData } from '../sea-ice-volume-data.mjs';
import { parseMethaneData } from '../methane-data.mjs';
import { parseSeaLevelData } from '../sea-level-data.mjs';
import { parseStationTemperatureData, STATION_SOURCE } from '../station-temperature-data.mjs';
import { parseCountryTemperatureData, COUNTRY_SOURCE } from '../country-temperature-data.mjs';
import { parseLocalTemperatureData } from '../local-temperature-data.mjs';
import { parseOceanPhData } from '../ocean-ph-data.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('dataset order and capabilities stay consistent with the selector', () => {
    assert.deepEqual(Object.keys(DATASET_CONFIG), ['local', 'temperature', 'temperaturenorth', 'temperaturesouth',
        'era5', 'era5daily', 'ocean', 'land', 'arcticvolume', 'arctic',
        'antarctic', 'sealevel', 'oceanph', 'co2', 'methane']);
    for (const [key, dataset] of Object.entries(DATASET_CONFIG)) {
        assert.equal(dataset.id, key);
        assert.equal(dataset.supportsInterpolation, key === 'temperature' || dataset.variantOf === 'temperature');
        assert.equal(Boolean(dataset.preserveMonthlyGaps),
            ['local', 'era5', 'era5daily', 'arctic', 'antarctic', 'arcticvolume', 'sealevel', 'oceanph', 'methane'].includes(key));
        assert.equal(typeof dataset.parse, 'function');
        if (key !== 'local') assert.ok(dataset.localPath.startsWith('data/'));
    }
    assert.equal(getDatasetByKey('toString'), undefined);
    assert.deepEqual(parseDatasetData('anything', 'unknown'), []);
});

test('Sea Ice defaults to Arctic volume while retaining both extent series', () => {
    const { arcticvolume, arctic, antarctic } = DATASET_CONFIG;
    assert.equal(arcticvolume.groupLabel, 'Sea Ice');
    assert.equal(arcticvolume.variantOf, undefined);
    assert.equal(arcticvolume.title, 'Arctic Sea Ice Volume');
    assert.match(arcticvolume.sourceLabel, /PIOMAS/);
    assert.equal(arctic.variantOf, arcticvolume.id);
    assert.equal(antarctic.variantOf, arcticvolume.id);
});

test('NOAA remote URLs are computed when requested, not at module import', () => {
    for (const key of ['ocean', 'land']) {
        assert.equal(typeof DATASET_CONFIG[key].remoteUrl, 'function');
        assert.equal(DATASET_CONFIG[key].remoteUrl(), getTemperatureDataUrl(key));
    }
});

const parsers = {
    temperature: parseGISSData,
    temperaturenorth: parseGISSData,
    temperaturesouth: parseGISSData,
    era5: parseEra5Data,
    era5daily: parseEra5DailyData,
    ocean: text => parseTemperatureData(text, 'ocean'),
    land: text => parseTemperatureData(text, 'land'),
    arctic: text => parseSeaIceData(text, 'north'),
    antarctic: text => parseSeaIceData(text, 'south'),
    arcticvolume: parseSeaIceVolumeData,
    sealevel: parseSeaLevelData,
    oceanph: parseOceanPhData,
    co2: parseCO2MonthlyData,
    methane: parseMethaneData
};
for (const [key, parse] of Object.entries(parsers)) {
    test(key + ': registry routes the bundled snapshot without changing scientific values', async () => {
        const text = await read(DATASET_CONFIG[key].localPath);
        const data = parseDatasetData(text, key);
        assert.ok(hasUsableData(data));
        assert.deepEqual(data, parse(text));
    });
}

test('GISTEMP hemisphere variants use their own records and native hundredths even when January starts at zero', async () => {
    const north = DATASET_CONFIG.temperaturenorth, south = DATASET_CONFIG.temperaturesouth;
    assert.equal(north.variantOf, 'temperature');
    assert.equal(south.variantOf, 'temperature');
    assert(north.snapshotOnly && south.snapshotOnly);
    const n = await read(north.localPath), s = await read(south.localPath);
    assert(isGistempTable(n, 'NH'));
    assert(isGistempTable(s, 'SH'));
    for (const [text, key] of [[n, north.id], [s, south.id]]) {
        const data = parseDatasetData(text, key);
        assert.equal(data[0].year, 1880);
        const row = text.match(/^1880\s+.*$/m)[0].split(/\s+/);
        assert.deepEqual(data[0].anomalies, row.slice(1, 13).map(value => Number(value) * 0.01));
        assert(data.at(-1).year >= 2026);
        assert(data.flatMap(entry => entry.anomalies).every(value => Math.abs(value) < 4));
    }
    assert.deepEqual(parseDatasetData(s, north.id), []);
    assert.deepEqual(parseDatasetData(n, south.id), []);
    const fixture = 'S.HEMISPH. Land-Ocean Temperature Index in 0.01 degrees Celsius base period: 1951-1980\n1880 0 3';
    assert.deepEqual(parseDatasetData(fixture, south.id)[0].anomalies, [0, 0.03]);
    assert.deepEqual(parseGISSData('1880 -0.2 0.3')[0].anomalies, [-0.2, 0.3]);
});

test('text datasets reject one another instead of silently relabeling measurements', async () => {
    const keys = ['temperature', 'temperaturenorth', 'temperaturesouth', 'co2', 'methane', 'arcticvolume'];
    for (const source of keys) {
        const text = await read(DATASET_CONFIG[source].localPath);
        for (const target of keys) {
            if (source !== target) assert.deepEqual(parseDatasetData(text, target), [], source + ' as ' + target);
        }
    }
});

test('global imports validate units and years while retaining simple temperature tables', () => {
    const parse = text => parseDatasetData(text, 'temperature');
    assert.deepEqual(parse('1880 0 3\n1882 100 101')[0].anomalies, [0, 0.03]);
    assert.deepEqual(parse('# Celsius\n1880 0 .3\n1881 -0.5 0.4')[1].anomalies, [-0.5, 0.4]);
    for (const invalid of ['1880 3 4\n1880 5 6', '1880 3 4\n1879 5 6', '1880 1.2abc 1.3',
        '1880 1.2 23', '1880 1 Infinity', 'GLOBAL Land-Ocean Temperature Index in Fahrenheit\n1880 3 4']) {
        assert.deepEqual(parse(invalid), []);
    }
});

test('local snapshots select the correct parser for reanalysis, stations and countries', async () => {
    for (const [directory, parse, pick] of [
        ['weather-stations', parseStationTemperatureData, catalog => {
            const id = catalog.stations[0].id;
            return id.slice(0, 2) + '/' + id;
        }],
        ['country-temperature', parseCountryTemperatureData, () => 'DE']
    ]) {
        const catalog = JSON.parse(await read('data/' + directory + '/catalog.json'));
        const text = await read('data/' + directory + '/' + pick(catalog) + '.json');
        const data = parseDatasetData(text, 'local');
        assert.ok(hasUsableData(data));
        assert.deepEqual(data, parse(JSON.parse(text)));
    }
    const snapshot = { version: 1, source: 'Open-Meteo', model: 'era5_land', units: 'celsius',
        location: { name: 'Berlin', latitude: 52.52, longitude: 13.41, timezone: 'Europe/Berlin' },
        grid: { latitude: 52.5, longitude: 13.4, elevation: 38, timezone: 'Europe/Berlin' },
        through: '1980-12', fetchedAt: '2025-01-01T00:00:00Z',
        records: Array.from({ length: 360 }, (_, i) => ({
            month: `${1951 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`, mean: i % 12
        })) };
    const data = parseDatasetData(JSON.stringify(snapshot), 'local');
    assert.ok(hasUsableData(data));
    assert.deepEqual(data, parseLocalTemperatureData(snapshot));
    assert.deepEqual(parseDatasetData(snapshot, 'local', 'temperature'), parseLocalTemperatureData(snapshot, 'temperature'));
    assert.deepEqual(parseDatasetData('not JSON', 'local'), []);
});

test('local source presentation follows the displayed snapshot before the selected mode', () => {
    assert.equal(getDatasetPresentation('temperature'), DATASET_CONFIG.temperature);
    assert.equal(getDatasetPresentation('local').sourceHref, STATION_SOURCE);
    assert.equal(getDatasetPresentation('local', { mode: 'era5' }).sourceLabel, 'Open-Meteo / ERA5-Land');
    assert.equal(getDatasetPresentation('local', { mode: 'station' }).sourceHref, STATION_SOURCE);
    assert.equal(getDatasetPresentation('local', { mode: 'country' }).sourceHref, COUNTRY_SOURCE);
    assert.equal(getDatasetPresentation('local', { mode: 'country', snapshot: { station: {} } }).sourceHref, STATION_SOURCE);
    assert.equal(getDatasetPresentation('local', { mode: 'station', snapshot: { country: {} } }).sourceHref, COUNTRY_SOURCE);
    assert.equal(getDatasetPresentation('local', { mode: 'station', snapshot: {} }), DATASET_CONFIG.local);
    assert.equal(getDatasetPresentation('unknown'), undefined);
});

test('usable-data checks require at least one finite monthly value and year', () => {
    for (const data of [null, {}, [], [null], [{ year: 2025, anomalies: [NaN, null] }],
        [{ year: '2025', anomalies: [1] }], [{ year: Infinity, anomalies: [1] }]]) {
        assert.equal(hasUsableData(data), false);
    }
    assert.equal(hasUsableData([{ year: 2025, anomalies: [NaN, 1] }]), true);
});

test('a line requires two distinct observations, respecting preserved calendar gaps', () => {
    assert.equal(hasRenderableData([{ year: 2025, anomalies: [1] }]), false);
    assert.equal(hasRenderableData([{ year: 2025, anomalies: [1, 2], fractions: [0, 0] }]), false);
    assert.equal(hasRenderableData([{ year: 2025, anomalies: [NaN, 1] }]), false);
    const isolated = [{ year: 2025, anomalies: [1, 2], fractions: [0, 2 / 12] }];
    assert.equal(hasRenderableData(isolated, true), false);
    assert.equal(hasRenderableData(isolated), true);
    assert.equal(hasRenderableData([{ year: 2025, anomalies: [1], fractions: [11 / 12] },
        { year: 2026, anomalies: [2], fractions: [0] }], true), true);
});
