import { readFile, writeFile } from 'node:fs/promises';

const destination = new URL('../data/GLB.Ts+dSST.txt', import.meta.url);
const firstYear = 1880;
const normalize = text => text.replace(/\r\n/g, '\n');

function publishedMonths(text) {
    const lines = text.split('\n');
    const rows = lines.filter(line => /^\s*\d{4}\s/.test(line));
    const invalid = () => new Error('Invalid or incomplete GISTEMP table; local file was not changed.');
    if (!/^GLOBAL Land-Ocean Temperature Index in 0\.01 degrees Celsius\s+base period: 1951-1980$/.test(lines[0].trim())
        || !rows.length) throw invalid();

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

const downloaded = process.argv[2];
if (!downloaded) throw new Error('Usage: node scripts/update-gistemp-data.mjs <downloaded GISTEMP table>');
const text = normalize(await readFile(downloaded, 'utf8'));
const previous = normalize(await readFile(destination, 'utf8'));
if (publishedMonths(text) < publishedMonths(previous)) {
    throw new Error('NASA returned an older GISTEMP table; local file was not changed.');
}
if (text === previous) {
    console.log('GISTEMP is up to date.');
} else {
    await writeFile(destination, text);
    console.log('Updated the GISTEMP snapshot.');
}
