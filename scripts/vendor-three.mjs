import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = resolve(import.meta.dirname, '../node_modules/three');
const target = resolve(import.meta.dirname, '../vendor/three');
const files = [
    ['LICENSE', 'LICENSE'],
    ['build/three.module.min.js', 'three.mjs'],
    ['examples/jsm/controls/OrbitControls.js', 'OrbitControls.mjs'],
    ['examples/jsm/exporters/GLTFExporter.js', 'GLTFExporter.mjs'],
    ['examples/jsm/utils/TextureUtils.js', 'TextureUtils.mjs'],
    ['examples/jsm/lines/LineSegments2.js', 'LineSegments2.mjs'],
    ['examples/jsm/lines/LineSegmentsGeometry.js', 'LineSegmentsGeometry.mjs'],
    ['examples/jsm/lines/LineMaterial.js', 'LineMaterial.mjs']
];

await mkdir(target, { recursive: true });
for (const [input, output] of files) {
    let content = await readFile(resolve(source, input), 'utf8');
    if (input.startsWith('examples/')) {
        content = content.replace(/(\bfrom\s+)'([^']+)'/g, (statement, prefix, specifier) => {
            const dependency = specifier === 'three' ? 'three.mjs' : files.find(([file]) =>
                resolve(source, input, '..', specifier) === resolve(source, file))?.[1];
            if (!dependency) throw new Error(`Unexpected dependency in ${input}: ${specifier}`);
            return `${prefix}'./${dependency}'`;
        });
    }
    await writeFile(resolve(target, output), content.replaceAll('\r\n', '\n'));
}
