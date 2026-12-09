import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

test('archived datasets are absent from the app, cache, docs and active workflows', async () => {
    const workflows = await readdir(new URL('.github/workflows/', root));
    assert(!workflows.some(name => /oras5|giomas|enso/i.test(name)));
    for (const file of ['index.html', 'service-worker.js', 'scripts/readme-video.mjs',
        'datasets.mjs', 'dataset-loader.mjs', 'gistemp-data.mjs',
        'README.md', 'docs/data-methods.md', 'docs/maintenance.md',
        ...workflows.map(name => '.github/workflows/' + name)]) {
        assert.doesNotMatch(await readFile(new URL(file, root), 'utf8'), /oras5|giomas|\benso\b|Rnino34/i, file);
    }
});

test('archived code, snapshots, tests and workflow templates are retained outside active paths', async () => {
    for (const model of ['oras5', 'giomas']) {
        for (const file of [`${model}-data.mjs`, `data/${model}-sea-ice-volume.json`,
            `scripts/update_${model}_data.py`, `scripts/requirements-${model}.txt`,
            `scripts/check-${model}-data.cjs`, `tests/${model}-data.test.mjs`,
            `tests/test_${model}_data.py`, `docs/${model}-setup.md`,
            `.github/workflows/update-${model}-data.yml`]) {
            await assert.rejects(access(new URL(file, root)), { code: 'ENOENT' });
            await access(new URL('archive/sea-ice-models/' + file, root));
        }
    }
    for (const file of ['enso-data.mjs', 'data/Rnino34.ascii.txt',
        'scripts/update-enso-data.mjs', 'tests/enso-data.test.mjs']) {
        await assert.rejects(access(new URL(file, root)), { code: 'ENOENT' });
        await access(new URL('archive/enso/' + file, root));
    }
});
