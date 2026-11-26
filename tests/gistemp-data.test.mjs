import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

function table(year = 1881, months = [-10, -5], firstMonth = -20) {
    const pad = Array(Math.max(0, 12 - months.length)).fill('***');
    return 'GLOBAL Land-Ocean Temperature Index in 0.01 degrees Celsius base period: 1951-1980\n'
        + `1880 ${firstMonth}${' -20'.repeat(11)}\n`
        + `${year} ${[...months, ...pad].join(' ')}\n`;
}

test('GISTEMP updater preserves an unchanged snapshot, accepts revisions, and rejects invalid or older tables', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'climate-gistemp-test-'));
    try {
        await mkdir(path.join(directory, 'scripts'));
        await mkdir(path.join(directory, 'data'));
        const updater = path.join(directory, 'scripts/update-gistemp-data.mjs');
        const snapshot = path.join(directory, 'data/GLB.Ts+dSST.txt');
        const download = path.join(directory, 'download.txt');
        await copyFile(new URL('../scripts/update-gistemp-data.mjs', import.meta.url), updater);
        const run = async candidate => {
            await writeFile(download, candidate);
            return spawnSync(process.execPath, [updater, download], { encoding: 'utf8' });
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
    } finally {
        assert(path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep));
        await rm(directory, { recursive: true, force: true });
    }
});
