import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, writeFile, mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildEra5Snapshots, parseEra5Data, parseEra5DailyData, getEra5CalendarDate, getEra5DayOffset,
    isEra5SnapshotRegression } from '../era5-data.mjs';
import { createSeasonalColorModel } from '../spiral-colors.mjs';

const csv = (cadence, rows) => [
    `# Title: ERA5 ${cadence} 2m temperature, Global domain`,
    '# Reference period: 1991-2020',
    'date,t2m,anom_1991_2020',
    ...rows.map(([date, value]) => `${date},14,${value}`),
].join('\r\n');
const monthly = (count = 2, last = 0.1) => csv('monthly', Array.from({ length: count }, (_, index) => [
    `1940-${String(index + 1).padStart(2, '0')}-01`, index === count - 1 ? last : -0.5,
]));
const daily = (through = '1940-03-03', value = date => date.startsWith('1940-03') ? Number(date.slice(-2)) / 2 : -0.3) => {
    const rows = [];
    for (let stamp = Date.UTC(1940, 0, 1); stamp <= Date.parse(through); stamp += 86400000) {
        const date = new Date(stamp).toISOString().slice(0, 10);
        rows.push([date, value(date)]);
    }
    return csv('daily', rows);
};
const now = new Date('1940-03-05T10:00:00Z');
const parse = (snapshot, at = now) => parseEra5Data(JSON.stringify(snapshot), at);
const buildEra5Snapshot = (...args) => buildEra5Snapshots(...args).monthly;

test('daily observations preserve leap days and month headings without interpolation', () => {
    const { daily: snapshot } = buildEra5Snapshots(monthly(), daily(), now);
    const [year] = parseEra5DailyData(JSON.stringify(snapshot), now);
    assert.equal(year.anomalies.length, 63);
    assert.deepEqual(getEra5CalendarDate(year.year + year.fractions[0]), { year: 1940, month: 0, day: 1 });
    assert.equal(year.anomalies[59], -0.3);
    assert.equal(year.fractions[59], 1 / 12, 'February 29 lands on the February label');
    assert.deepEqual(getEra5CalendarDate(year.year + year.fractions[59]), { year: 1940, month: 1, day: 29 });
    assert.equal(year.fractions[60], (1 + 1 / 31) / 12);
    assert.deepEqual(getEra5CalendarDate(year.year + year.fractions[60]), { year: 1940, month: 2, day: 1 });
    assert.equal(year.fractions[62], parse(buildEra5Snapshot(monthly(), daily(), now))[0].fractions.at(-1),
        'March 3 must align with the provisional monthly value through March 3');
    assert.equal(getEra5DayOffset(year.year + year.fractions[59], 1), (Date.UTC(1941, 1, 28) - Date.UTC(1940, 0, 1)) / 86400000);
    assert.deepEqual(parseEra5DailyData(JSON.stringify({ ...snapshot, through: '1940-03-02' }), now), []);
    assert.deepEqual(parseEra5DailyData(JSON.stringify(snapshot), new Date('1940-03-03T12:00:00Z')), []);
});

test('month-to-date uses same-day anomalies and does not invent unreported days', () => {
    const snapshot = buildEra5Snapshot(monthly(), daily(), now);
    assert.deepEqual(snapshot.monthly, { '1940-01': -0.5, '1940-02': 0.1 });
    assert.deepEqual(snapshot.monthToDate, { month: '1940-03', dailyAnomalies: [0.5, 1, 1.5] });
    const data = parse(snapshot);
    assert.deepEqual(data, [{ year: 1940, anomalies: [-0.5, 0.1, 1], fractions: [0, 1 / 12, (1 + 3 / 31) / 12],
        provisional: { through: '1940-03-03', days: 3, daysInMonth: 31 } }]);
    const colorModel = createSeasonalColorModel(data);
    assert.equal(colorModel.yearlyMonthCountAt(1940), 2);
    assert.equal(colorModel.anomalyAt(1940 + 2 / 12), null);
});

test('a fully reported leap month remains provisional until its published mean replaces it', () => {
    const before = buildEra5Snapshot(monthly(1), daily(), now);
    assert.equal(before.monthToDate.month, '1940-02');
    assert.equal(before.monthToDate.dailyAnomalies.length, 29);
    const threePublished = buildEra5Snapshot(monthly(3, 0.25), daily('1940-03-31', () => 0.5), new Date('1940-04-03Z'));
    assert.equal(threePublished.monthToDate, null);
    assert.equal(threePublished.monthly['1940-03'], 0.25);
    assert.equal(isEra5SnapshotRegression(before, threePublished), false);

    const twoPublished = buildEra5Snapshot(monthly(2, -0.2), daily('1940-02-29'), now);
    assert.equal(twoPublished.monthToDate, null);
    assert.equal(parse(twoPublished)[0].anomalies.at(-1), -0.2);
    assert.equal(isEra5SnapshotRegression(before, twoPublished), false);
});

test('an unpublished January starts a new year but does not count as a published month', () => {
    const at = new Date('1941-01-04Z');
    const data = parse(buildEra5Snapshot(monthly(12), daily('1941-01-02', () => 0.5), at), at);
    assert.deepEqual(data.at(-1), { year: 1941, anomalies: [0.5], fractions: [(-1 + 2 / 31) / 12],
        provisional: { through: '1941-01-02', days: 2, daysInMonth: 31 } });
    assert.equal(createSeasonalColorModel(data).yearlyMonthCountAt(1941), 0);
});

test('unexpected, missing or invalid upstream rows are rejected', () => {
    for (const bad of [daily().replace('Global domain', 'Northern Hemisphere'),
        daily().replace('1991-2020', '1951-1980'), daily().replace('anom_1991_2020', 'wrong_column'),
        daily().replace(/1940-02-29[^\n]*\n/, ''), daily().replace('1940-03-03,14,1.5', '1940-03-02,14,1.5'),
        daily().replace('1940-03-03,14,1.5', '1940-03-03,14,'), daily('1940-01-31'), daily('1940-03-05', () => 1), '<html>error</html>']) {
        assert.throws(() => buildEra5Snapshot(monthly(), bad, now), /ERA5/);
    }
    assert.throws(() => buildEra5Snapshot(monthly(3), daily(), now), /ERA5 monthly record/);
});

test('snapshot validation rejects unprovenanced, out-of-order and invalid month-to-date data', () => {
    const valid = buildEra5Snapshot(monthly(), daily(), now);
    for (const bad of [{ ...valid, baseline: '1951-1980' }, { ...valid, monthly: { '1940-01': 1, '1940-04': 1 } },
        { ...valid, monthToDate: { month: '1940-02', dailyAnomalies: [1] } },
        { ...valid, monthToDate: { month: '1940-03', dailyAnomalies: [] } },
        { ...valid, monthToDate: { month: '1940-03', dailyAnomalies: [1, null] } },
        { ...valid, monthToDate: { month: '1940-03', dailyAnomalies: Array(32).fill(1) } }]) {
        assert.deepEqual(parse(bad), []);
    }
    assert.deepEqual(parse(valid, new Date('1940-03-02Z')), []);
});

test('the bundled Climate Pulse snapshot spans 1940 to the modern record', async () => {
    const text = await readFile(new URL('../data/era5-temperature.json', import.meta.url), 'utf8');
    const data = parseEra5Data(text);
    assert.equal(data[0]?.year, 1940);
    assert.equal(data[0].anomalies.length, 12);
    assert.ok(data.at(-1).year >= 2026);
    assert.ok(data.flatMap(entry => entry.anomalies).every(Number.isFinite));
    assert.ok(Buffer.byteLength(text) < 64 * 1024, 'bundle only monthly history and the unpublished month');
});

test('updater publishes revisions but keeps the last valid data on truncated or failed downloads', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'climate-era5-test-'));
    try {
        for (const folder of ['scripts', 'data', 'vendor/d3-dsv']) await mkdir(path.join(directory, folder), { recursive: true });
        for (const file of ['era5-data.mjs', 'vendor/d3-dsv/dsv.mjs', 'scripts/update-era5-data.mjs']) {
            await copyFile(new URL('../' + file, import.meta.url), path.join(directory, file));
        }
        const destination = path.join(directory, 'data/era5-temperature.json');
        const run = (months, days, status = 200) => {
            const mock = `globalThis.fetch = async url => new Response(url.includes('/monthly/')
                ? ${JSON.stringify(months)} : ${JSON.stringify(days)}, { status: ${status} });`;
            return spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
                path.join(directory, 'scripts/update-era5-data.mjs')], { encoding: 'utf8' });
        };
        let result = run(monthly(), daily());
        assert.equal(result.status, 0, result.stderr);
        result = run(monthly(2, 0.8), daily('1940-03-03', () => 0.75));
        assert.equal(result.status, 0, result.stderr);
        const saved = await readFile(destination, 'utf8');
        const dailyFile = path.join(directory, 'data/era5-daily.json');
        const dailySaved = await readFile(dailyFile, 'utf8');
        assert.equal(JSON.parse(dailySaved).through, '1940-03-03');
        assert.equal(JSON.parse(saved).monthly['1940-02'], 0.8);
        assert.deepEqual(JSON.parse(saved).monthToDate.dailyAnomalies, [0.75, 0.75, 0.75]);
        for (const bad of [run(monthly(), daily('1940-03-02')), run(monthly(1), daily()), run(monthly(), 'Unavailable'),
            run(monthly(), daily(), 503)]) {
            assert.notEqual(bad.status, 0);
            assert.equal(await readFile(destination, 'utf8'), saved);
            assert.equal(await readFile(dailyFile, 'utf8'), dailySaved);
        }
        result = run(monthly(3, 0.9), daily('1940-03-31', () => 0.75));
        assert.equal(result.status, 0, result.stderr);
        assert.equal(JSON.parse(await readFile(destination, 'utf8')).monthToDate, null);
    } finally {
        assert(path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep));
        await rm(directory, { recursive: true, force: true });
    }
});
