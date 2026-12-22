import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { rebaseGistempToPreindustrial } from '../gistemp-data.mjs';

function table(year = 1881, months = [-10, -5], firstMonth = -20) {
    const pad = Array(Math.max(0, 12 - months.length)).fill('***');
    return 'GLOBAL Land-Ocean Temperature Index in 0.01 degrees Celsius base period: 1951-1980\n'
        + `1880 ${firstMonth}${' -20'.repeat(11)}\n`
        + `${year} ${[...months, ...pad].join(' ')}\n`;
}

test('pre-industrial rebasing preserves the source and gaps and shifts every observation by +0.19 C', () => {
    const fractions = Object.freeze([0, 1 / 12, 3 / 12]);
    const anomalies = Object.freeze([-0.19, 1.2, null]);
    const data = Object.freeze([Object.freeze({ year: 1880, fractions, anomalies })]);
    const [rebased] = rebaseGistempToPreindustrial(data);
    assert.equal(rebased.year, 1880);
    assert.deepEqual(rebased.fractions, fractions);
    assert.deepEqual(rebased.anomalies, [0, 1.39, null]);
    assert.deepEqual(data[0].anomalies, [-0.19, 1.2, null]);
});

test('GISTEMP updater preserves an unchanged snapshot, accepts revisions, and rejects invalid or older tables', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'climate-gistemp-test-'));
    try {
        await mkdir(path.join(directory, 'scripts'));
        await mkdir(path.join(directory, 'data'));
        const updater = path.join(directory, 'scripts/update-gistemp-data.mjs');
        const snapshot = path.join(directory, 'data/GLB.Ts+dSST.txt');
        const download = path.join(directory, 'download.txt');
        await copyFile(new URL('../scripts/update-gistemp-data.mjs', import.meta.url), updater);
        await copyFile(new URL('../gistemp-data.mjs', import.meta.url), path.join(directory, 'gistemp-data.mjs'));
        const run = async (candidate, ...args) => {
            await writeFile(download, candidate);
            return spawnSync(process.execPath, [updater, download, ...args], { encoding: 'utf8' });
        };

        const original = table().replaceAll('\n', '\r\n');
        await writeFile(snapshot, original);
        const unchanged = await run(table());
        assert.equal(unchanged.status, 0, unchanged.stderr);
        assert.equal(await readFile(snapshot, 'utf8'), original);

        const updated = table(1881, [-10, -5, 3], -19);
        for (const valid of [table(1881, [-10, -5], -19), updated]) {
            const result = await run(valid);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(await readFile(snapshot, 'utf8'), valid);
        }

        for (const invalid of [table(), table(1882), table(1881, [-10, '***', 3]), '<html>Unavailable</html>']) {
            const result = await run(invalid);
            assert.equal(result.status, 1, result.stderr);
            assert.equal(await readFile(snapshot, 'utf8'), updated);
        }
        for (const [region, heading] of [['NH', 'N.HEMISPH.'], ['SH', 'S.HEMISPH.']]) {
            const regionalSnapshot = path.join(directory, `data/${region}.Ts+dSST.txt`);
            const previousRegion = table().replace('GLOBAL', heading);
            await writeFile(regionalSnapshot, previousRegion);
            assert.equal((await run(updated, region)).status, 1, 'Do not overwrite a hemisphere with the global table');
            assert.equal(await readFile(regionalSnapshot, 'utf8'), previousRegion);
            const newRegion = updated.replace('GLOBAL', heading);
            const result = await run(newRegion, region);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(await readFile(regionalSnapshot, 'utf8'), newRegion);
            assert.equal(await readFile(snapshot, 'utf8'), updated);
        }
    } finally {
        assert(path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep));
        await rm(directory, { recursive: true, force: true });
    }
});
