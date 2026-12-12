import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseCO2MonthlyData, co2PpmToSpiralValue, spiralValueToCo2Ppm } from '../co2-data.mjs';

test('CO2 preserves native concentrations and calendar months across years', () => {
    const data = parseCO2MonthlyData('# NOAA monthly data\n2025 1 2025.04 426.65 425.00\n'
        + '2024 12 2024.95 425.42 424.00\n');
    assert.deepEqual(data.map(entry => entry.year), [2024, 2025]);
    assert.deepEqual(data[0].fractions, [11 / 12]);
    assert.deepEqual(data[1].fractions, [0]);
    assert.deepEqual(data[1].displayValues, [426.65]);
    assert.equal(data[1].anomalies[0], (426.65 - 280) / 50);
});

test('CO2 retains the existing missing-average fallback and excludes unavailable values', () => {
    const data = parseCO2MonthlyData('2024 1 2024.04 -99.99 421.00\n2024 2 2024.12 -99.99 -99.99\n'
        + '2024 3 2024.20 423.00 422.00\n');
    assert.deepEqual(data[0].displayValues, [421, 423]);
    assert.deepEqual(data[0].fractions, [0, 2 / 12]);
    assert.deepEqual(parseCO2MonthlyData('# Header\ninvalid\n'), []);
});

test('CO2 display conversion is reversible without changing ppm', () => {
    for (const ppm of [280, 315.71, 330, 380, 426.65, 430, 450]) {
        assert.ok(Math.abs(spiralValueToCo2Ppm(co2PpmToSpiralValue(ppm)) - ppm) < 1e-10);
    }
});

test('bundled CO2 records preserve every usable source value and monthly date', async () => {
    const text = await readFile(new URL('../data/co2_mm_mlo.txt', import.meta.url), 'utf8');
    const rows = text.split(/\r?\n/).filter(line => /^\s*\d{4}\s/.test(line))
        .map(line => line.trim().split(/\s+/).map(Number))
        .map(([year, month, , average, deseasonalized]) => ({ year, month, ppm: average > 0 ? average : deseasonalized }))
        .filter(row => row.ppm > 0);
    const data = parseCO2MonthlyData(text);
    assert.ok(rows.length > 800);
    assert.deepEqual(data.flatMap(entry => entry.displayValues), rows.map(row => row.ppm));
    assert.deepEqual(data.flatMap(entry => entry.fractions.map(fraction => Math.round((entry.year + fraction) * 12))),
        rows.map(row => row.year * 12 + row.month - 1));
});

test('the CO2 updater allows additions and revisions without replacing the snapshot on bad downloads', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'climate-co2-test-'));
    try {
        await mkdir(join(directory, 'scripts'));
        await mkdir(join(directory, 'data'));
        for (const file of ['co2-data.mjs', 'scripts/update-co2-data.mjs', 'data/co2_mm_mlo.txt']) {
            await copyFile(new URL('../' + file, import.meta.url), join(directory, file));
        }
        const destination = join(directory, 'data/co2_mm_mlo.txt');
        const payload = join(directory, 'response.txt');
        const mock = 'globalThis.fetch = async () => new Response(await '
            + '(await import("node:fs/promises")).readFile(process.env.CO2_TEST_PAYLOAD, "utf8"), '
            + '{status: Number(process.env.CO2_TEST_STATUS)});';
        const run = async (text, status = 200) => {
            await writeFile(payload, text);
            return spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
                join(directory, 'scripts/update-co2-data.mjs')], {
                env: { ...process.env, CO2_TEST_PAYLOAD: payload, CO2_TEST_STATUS: String(status) }, encoding: 'utf8'
            });
        };
        const original = await readFile(destination, 'utf8');
        const unchanged = await run(original);
        assert.equal(unchanged.status, 0, unchanged.stderr);
        assert.equal(await readFile(destination, 'utf8'), original);
        const last = parseCO2MonthlyData(original).at(-1);
        const nextMonth = last.year * 12 + Math.round(last.fractions.at(-1) * 12) + 1;
        const revision = original.replace(/\b315\.71\b/, '315.72').trimEnd() + '\n'
            + `${Math.floor(nextMonth / 12)} ${nextMonth % 12 + 1} ${(nextMonth + 0.5) / 12} 431.72 431.10 30 0.61 0.26\n`;
        const updated = await run(revision);
        assert.equal(updated.status, 0, updated.stderr);
        assert.equal(await readFile(destination, 'utf8'), revision);

        for (const [invalid, status, message] of [
            [original, 200, /older CO2 series/],
            [revision.replace(/^ *1958 +4[^\n]*\n/m, ''), 200, /incomplete.*CO2/],
            ['<html>Unavailable</html>', 200, /Invalid.*CO2/],
            [revision, 503, /HTTP 503/]
        ]) {
            const result = await run(invalid, status);
            assert.notEqual(result.status, 0);
            assert.match(result.stderr, message);
            assert.equal(await readFile(destination, 'utf8'), revision);
        }
    } finally {
        assert(resolve(directory).startsWith(resolve(tmpdir()) + sep));
        await rm(directory, { recursive: true, force: true });
    }
});
