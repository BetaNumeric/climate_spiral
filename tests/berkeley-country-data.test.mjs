import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { BERKELEY_COUNTRY_HREF, BERKELEY_COUNTRY_SOURCE, fetchCountryCatalog, fetchCountryData, findBerkeleyOption,
    parseCountryTemperatureData, readCountryCatalog, readCountrySnapshot } from '../country-temperature-data.mjs';
import { getDatasetPresentation, parseDatasetData } from '../datasets.mjs';
import { parseBerkeleyCountryTable, prepareBerkeleyCountries, validateBerkeleyUpdate } from '../scripts/prepare-berkeley-countries.mjs';

const now = new Date('2021-01-19T00:00:00Z');
const germany = { code: 'DE', name: 'Germany', region: 'Germany' };
const denmark = { code: 'DK', name: 'Denmark', region: 'Denmark' };
const palau = { code: 'PW', name: 'Palau', region: 'Palau_Isl' };
const monthRows = Array.from({ length: 360 }, (_, i) => ({
    month: `${1951 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`, mean: 10
}));
const reference = (country = germany) => ({ country, through: '1980-12', records: monthRows });
function bestTable(region = 'Germany', missing = '') {
    return [
        '% Berkeley Earth High-Resolution Temperature Data - Beta Release',
        '% Temperatures are in Celsius and reported as anomalies relative to the',
        '% Jan 1951-Dec 1980 average.', '%   Land_TAVG_Monthly',
        '% This analysis was run on 09-Dec-2020 09:50:53', `%%   Name: ${region}`,
        '%%  Estimated Jan 1951-Dec 1980 absolute temperature (C): 10.00 +/- 0.30',
        '% Estimated Jan 1951-Dec 1980 monthly absolute temperature (C):',
        '%       Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec',
        '%%      -5.00 0.00 0.00 0.00 0.00 0.00 5.00 0.00 0.00 0.00 0.00 0.00',
        '  1800     1   -2.500 0.500',
        ...monthRows.map(({ month }) => month.replace('-', ' ') + (month === missing ? ' NaN NaN' : ' 0.100 0.200')),
        '  2000     1    0.200 0.300', '  2000     2   NaN NaN', '  2000     3    0.300 0.400',
        '  2000     4    0.000 0.000', '  2020    11    1.200 0.300', '  2020    12    3.000 0.300', ''
    ].join('\n');
}
const table = (region = 'Germany', missing) => ({ file: `${region}-TAVG-monthly.txt`, text: bestTable(region, missing) });
const prepare = () => prepareBerkeleyCountries([table()], [reference()], now);

test('BEST-HR parsing keeps published anomalies, reconstructs actual temperature, and retains calendar gaps', () => {
    const raw = parseBerkeleyCountryTable(bestTable(), now);
    assert.equal(raw.normals[0], 5);
    assert.equal(raw.normals[6], 15);
    assert.equal(raw.baselineMonths, 360);
    assert.equal(raw.through, '2020-11', 'The release month is still incomplete when importing an older archive');
    assert.throws(() => parseBerkeleyCountryTable(bestTable().replace('Land_TAVG_Monthly', 'Land_TMIN_Monthly'), now), /BEST-HR/);
    assert.throws(() => parseBerkeleyCountryTable(bestTable().replace('2000     3', '2000     2'), now), /duplicate/);
    assert.throws(() => parseBerkeleyCountryTable(bestTable().replace('09-Dec-2020', '31-Feb-2020'), now), /date/);

    const text = prepare().files.get('DE.json');
    const snapshot = readCountrySnapshot(text, now);
    assert.equal(snapshot.location.name, 'Germany (country average)');
    assert.equal(snapshot.records[0].mean, 2.5);
    assert.equal(parseDatasetData(snapshot, 'local')[0].anomalies[0], -2.5);
    assert.equal(parseCountryTemperatureData(text, 'temperature')[0].anomalies[0], 2.5);
    const baseline = parseCountryTemperatureData(text).find(row => row.year === 1951);
    assert.equal(baseline.anomalies[0], 0.1, 'Do not rebase the already published anomaly');
    const gaps = parseCountryTemperatureData(text).find(row => row.year === 2000);
    assert.deepEqual(gaps.fractions, [0, 2 / 12]);
    assert.equal(getDatasetPresentation('local', { snapshot }).sourceHref, BERKELEY_COUNTRY_HREF);
});

test('default selection leaves unavailable, older, incomplete, and unresolved regions on CRU', () => {
    const cyprus = { code: 'CY', name: 'Cyprus', region: 'Cyprus' };
    const result = prepareBerkeleyCountries([table(), table('Cyprus'), table('Palau', '1960-05'), table('Brazil')],
        [reference(), reference(cyprus), reference(palau), { ...reference({ code: 'BR', name: 'Brazil', region: 'Brazil' }), through: '2021-12' },
            reference({ code: 'KI', name: 'Kiribati', region: 'Kiribati' })], now);
    assert.deepEqual([...result.files.keys()], ['DE.json']);
    assert.deepEqual(result.report.countries.map(country => country.decision), ['Berkeley Earth default', 'Northern Cyprus is tabulated separately',
        'Incomplete 1951-1980 baseline', 'CRU has more usable coverage', 'No matching Berkeley Earth region']);
    const record = result.catalog.countries[0];
    assert.deepEqual(findBerkeleyOption({ ...germany, last: '2019-12', months: 360 }, result.catalog), { record, optional: false });
    assert.equal(findBerkeleyOption({ ...germany, last: '2021-12', months: 360 }, result.catalog), null);
    assert.equal(findBerkeleyOption({ ...germany, region: 'Different', last: '2019-12', months: 360 }, result.catalog), null);
});

test('newer records with fewer months are available as an option, but not the default', () => {
    const records = [...monthRows, ...Array.from({ length: 12 }, (_, i) => ({
        month: `2019-${String(i + 1).padStart(2, '0')}`, mean: 10
    }))];
    const cru = { country: germany, through: '2019-12', records };
    const result = prepareBerkeleyCountries([table()], [cru], now);
    const record = result.catalog.countries[0];
    assert.ok(result.files.has('DE.json'));
    assert.equal(result.report.countries[0].decision, 'Berkeley Earth option (CRU default)');
    assert.deepEqual(findBerkeleyOption({ ...germany, last: cru.through, months: records.length }, result.catalog), { record, optional: true });
    assert.equal(findBerkeleyOption({ ...germany, last: record.last, months: records.length }, result.catalog), null);
});

test('broader territory records are opt-in and retain their scope in the loaded location', async () => {
    const cru = { ...denmark, last: '2019-12', months: monthRows.length };
    const { catalog, files } = prepareBerkeleyCountries([table('Denmark')], [reference(denmark)], now);
    const record = catalog.countries[0];
    const text = files.get('DK.json');
    assert.ok(record.months > cru.months);
    assert.equal(record.scope, 'includes Greenland');
    assert.deepEqual(findBerkeleyOption(cru, catalog), { record, optional: true });
    assert.equal(readCountrySnapshot(text, now).location.name, 'Denmark (includes Greenland)');
    const options = { source: BERKELEY_COUNTRY_SOURCE, fetchImpl: async () => ({ ok: true, text: async () => text }) };
    await assert.rejects(fetchCountryData({ ...record, scope: undefined }, options), /different country record/);
    assert.throws(() => readCountryCatalog({ ...catalog, countries: [{ ...record, scope: '' }] }, BERKELEY_COUNTRY_SOURCE, now));
});

test('country files have source-specific catalog and hash validation', async () => {
    const { catalog, files } = prepare();
    const record = catalog.countries[0];
    const text = files.get('DE.json');
    assert.throws(() => readCountryCatalog(catalog), /catalog/);
    const loadedCatalog = await fetchCountryCatalog({ source: BERKELEY_COUNTRY_SOURCE, fetchImpl: async (url, options) => {
        assert.equal(url, './data/country-temperature/berkeley-earth/catalog.json');
        assert.equal(options.cache, 'no-store');
        return { ok: true, json: async () => catalog };
    } });
    assert.equal(loadedCatalog.countries[0].first, '1800-01');
    const snapshot = await fetchCountryData(record, { source: BERKELEY_COUNTRY_SOURCE, fetchImpl: async url => {
        assert.equal(url, './data/country-temperature/berkeley-earth/DE.json');
        return { ok: true, text: async () => text };
    } });
    assert.equal(snapshot.through, '2020-11');
    await assert.rejects(fetchCountryData(record, { source: BERKELEY_COUNTRY_SOURCE,
        fetchImpl: async () => ({ ok: true, text: async () => text + ' ' }) }), /being updated/);
    const invalid = JSON.parse(text);
    invalid.series.at(-1)[0] = invalid.through = '2020-12';
    assert.throws(() => readCountrySnapshot(invalid, now), /file/);
});

test('bundle updates reject partial, older, and reduced coverage', () => {
    const next = prepare();
    assert.throws(() => validateBerkeleyUpdate(next, null), /incomplete/);
    validateBerkeleyUpdate(next, next.catalog, 1);
    assert.throws(() => validateBerkeleyUpdate(next, { ...next.catalog, release: '2021-01-19' }, 1), /older/);
    const old = { ...next.catalog, countries: [{ ...next.catalog.countries[0], first: '1799-12' }] };
    assert.throws(() => validateBerkeleyUpdate(next, old, 1), /coverage/);
});

test('every bundled Berkeley Earth record matches the catalog', async () => {
    const root = new URL('../data/country-temperature/berkeley-earth/', import.meta.url);
    const catalog = readCountryCatalog(await readFile(new URL('catalog.json', root), 'utf8'), BERKELEY_COUNTRY_SOURCE);
    assert.ok(catalog.countries.length >= 170);
    for (const country of catalog.countries) {
        const text = await readFile(new URL(country.code + '.json', root), 'utf8');
        assert.equal(createHash('sha256').update(text).digest('hex'), country.hash, country.code);
        const snapshot = readCountrySnapshot(text);
        assert.equal(snapshot.source, BERKELEY_COUNTRY_SOURCE);
        assert.equal(snapshot.release, catalog.release);
        assert.equal(snapshot.country.code, country.code);
        assert.equal(snapshot.country.region, country.region);
        assert.equal(snapshot.scope, country.scope);
        assert.equal(snapshot.through, country.last);
        assert.equal(snapshot.records.length, country.months);
        assert.equal(snapshot.records[0].month, country.first);
    }
});
