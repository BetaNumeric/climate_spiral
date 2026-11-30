import { readFile, writeFile } from 'node:fs/promises';
import { isGistempTable } from '../gistemp-data.mjs';

const firstYear = 1880;
const normalize = text => text.replace(/\r\n/g, '\n');

function publishedMonths(text, region) {
    const rows = text.split('\n').filter(line => /^\s*\d{4}\s/.test(line));
    const invalid = () => new Error(`Invalid or incomplete GISTEMP ${region} table; local file was not changed.`);
    if (!isGistempTable(text, region) || !rows.length) throw invalid();

    let count = 0;
    for (const [index, line] of rows.entries()) {
        const [year, ...fields] = line.trim().split(/\s+/);
        const months = fields.slice(0, 12);
        if (Number(year) !== firstYear + index || months.length !== 12) throw invalid();
        let missing = false;
        for (const value of months) {
            if (/^\*+$/.test(value) && index === rows.length - 1) {
                missing = true;
            } else {
                if (missing || !/^[-+]?\d{1,3}$/.test(value)) throw invalid();
                count++;
            }
        }
    }
    if (!count) throw invalid();
    return count;
}

const [, , downloaded, region = 'GLB'] = process.argv;
if (!downloaded || !['GLB', 'NH', 'SH'].includes(region)) {
    throw new Error('Usage: node scripts/update-gistemp-data.mjs <downloaded GISTEMP table> [GLB|NH|SH]');
}
const destination = new URL(`../data/${region}.Ts+dSST.txt`, import.meta.url);
const text = normalize(await readFile(downloaded, 'utf8'));
const previous = normalize(await readFile(destination, 'utf8'));
if (publishedMonths(text, region) < publishedMonths(previous, region)) {
    throw new Error(`NASA returned an older GISTEMP ${region} table; local file was not changed.`);
}
if (text === previous) {
    console.log(`GISTEMP ${region} is up to date.`);
} else {
    await writeFile(destination, text);
    console.log(`Updated the GISTEMP ${region} snapshot.`);
}
