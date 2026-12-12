import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BERKELEY_COUNTRY_HREF, BERKELEY_COUNTRY_ID, BERKELEY_COUNTRY_LICENSE, BERKELEY_COUNTRY_SOURCE,
    readCountryCatalog, readCountrySnapshot } from '../country-temperature-data.mjs';
import { monthlyTemperatureAnomalies } from '../local-temperature-data.mjs';

const COUNTRY_DIR = fileURLToPath(new URL('../data/country-temperature/', import.meta.url));
const BERKELEY_DIR = join(COUNTRY_DIR, BERKELEY_COUNTRY_ID);
const REPORT_DIR = fileURLToPath(new URL('../.cache/berkeley-earth/', import.meta.url));
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const ALIASES = { AG: 'Antigua and Barbuda', BA: 'Bosnia and Herzegovina', BS: 'The Bahamas',
    CD: 'Democratic Republic of the Congo', CG: 'Republic of the Congo', CV: 'Cabo Verde', KN: 'Saint Kitts and Nevis',
    LC: 'Saint Lucia', MM: 'Myanmar', RS: 'Republic of Serbia', ST: 'Sao Tome and Principe', TT: 'Trinidad and Tobago',
    TZ: 'United Republic of Tanzania', US: 'United States of America', VC: 'Saint Vincent and the Grenadines' };
// Some Berkeley Earth regions include territory that CRU lists separately.
const BROADER_SCOPE = { DK: 'includes Greenland', FR: 'includes overseas territories', GB: 'includes overseas territories',
    NL: 'includes Caribbean territories', NO: 'includes Arctic and overseas territories', NZ: 'includes Pacific territories',
    US: 'includes overseas territories' };
const REVIEW_SCOPE = { CY: 'Northern Cyprus is tabulated separately', MA: 'Western Sahara coverage needs review' };
const nameKey = name => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const padMonth = month => String(month).padStart(2, '0');

export function parseBerkeleyCountryTable(text, now = new Date()) {
    if (typeof text !== 'string' || text.length > 200000 || !text.startsWith('% Berkeley Earth High-Resolution Temperature Data')
        || !/^% +Land_TAVG_Monthly\s*$/m.test(text) || !text.includes('Jan 1951-Dec 1980 average')
        || !text.includes('Temperatures are in Celsius')) {
        throw new Error('Not a BEST-HR monthly country temperature table.');
    }
    const sourceRegion = text.match(/^%+ +Name: *(.+)$/m)?.[1]?.trim();
    const analysis = text.match(/^% This analysis was run on (\d{2})-([A-Z][a-z]{2})-(\d{4}) \d{2}:\d{2}:\d{2}\s*$/m);
    const monthIndex = analysis && MONTHS.indexOf(analysis[2]);
    const release = analysis && monthIndex >= 0 ? `${analysis[3]}-${padMonth(monthIndex + 1)}-${analysis[1]}` : '';
    const date = new Date(release + 'T00:00:00Z');
    if (!sourceRegion || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== release
        || date > now) throw new Error('Invalid BEST-HR region or analysis date.');

    const annualNormal = Number(text.match(/^%+ +Estimated Jan 1951-Dec 1980 absolute temperature \(C\): +(-?\d+\.\d+)/m)?.[1]);
    const seasonalLine = text.match(/^% Estimated Jan 1951-Dec 1980 monthly absolute temperature \(C\):\r?\n%[^\r\n]*\r?\n%+ +([^\r\n]+)/m)?.[1];
    const offsets = seasonalLine?.trim().split(/\s+/).map(Number);
    // The exported 12 numbers are seasonal offsets, not full monthly temperatures.
    if (!Number.isFinite(annualNormal) || offsets?.length !== 12 || !offsets.every(Number.isFinite)
        || Math.abs(offsets.reduce((sum, value) => sum + value, 0) / 12) > 0.1) {
        throw new Error('Invalid BEST-HR seasonal reference values.');
    }
    const normals = offsets.map(value => Number((annualNormal + value).toFixed(2)));
    const series = [];
    let previous = '', baselineMonths = 0;
    const firstIncomplete = release.slice(0, 7);
    for (const line of text.trimEnd().split(/\r?\n/)) {
        const row = line.trim();
        if (!row || row.startsWith('%')) continue;
        const match = /^(\d{4})\s+(\d{1,2})\s+(NaN|[-+]?\d+\.\d+)\s+(NaN|\d+\.\d+)$/.exec(row);
        if (!match || Number(match[1]) < 1750 || Number(match[2]) < 1 || Number(match[2]) > 12) throw new Error('Invalid BEST-HR monthly row.');
        const month = `${match[1]}-${padMonth(match[2])}`;
        if (month <= previous) throw new Error('Unordered or duplicate BEST-HR month.');
        previous = month;
        const anomaly = Number(match[3]), uncertainty = Number(match[4]);
        if (month >= firstIncomplete || !Number.isFinite(anomaly) || !Number.isFinite(uncertainty)
            || (anomaly === 0 && uncertainty === 0)) continue;
        const mean = normals[Number(match[2]) - 1] + anomaly;
        if (mean < -100 || mean > 70) throw new Error('Invalid BEST-HR air temperature.');
        if (month >= '1951-01' && month <= '1980-12') baselineMonths++;
        series.push([month, anomaly, uncertainty]);
    }
    if (!series.length) throw new Error('No usable BEST-HR observations.');
    return { release, sourceRegion, normals, series, baselineMonths, first: series[0][0], through: series.at(-1)[0] };
}

function compareCountry(berkeley, cru) {
    const anomalies = new Map(monthlyTemperatureAnomalies(cru.records).flatMap(({ year, fractions, anomalies }) =>
        fractions.map((fraction, index) => [`${year}-${padMonth(Math.round(fraction * 12) + 1)}`, anomalies[index]])));
    const means = new Map(cru.records.map(row => [row.month, row.mean]));
    const recentFirst = new Date(Date.UTC(Number(cru.through.slice(0, 4)), Number(cru.through.slice(5)) - 60, 1)).toISOString().slice(0, 7);
    let overlap = 0, recent = 0, anomalyDifference = 0, meanDifference = 0;
    for (const [month, anomaly] of berkeley.series) {
        if (!anomalies.has(month)) continue;
        overlap++;
        if (month < recentFirst) continue;
        recent++;
        anomalyDifference += Math.abs(anomaly - anomalies.get(month));
        meanDifference += Math.abs(anomaly + berkeley.normals[Number(month.slice(5)) - 1] - means.get(month));
    }
    return { overlapMonths: overlap, cruMonthsMissingInBerkeley: cru.records.length - overlap,
        recent: { first: recentFirst, last: cru.through, months: recent,
            anomalyMaeC: recent ? anomalyDifference / recent : null, temperatureMaeC: recent ? meanDifference / recent : null } };
}

export function prepareBerkeleyCountries(tables, references, now = new Date()) {
    const parsed = [], rejectedTables = [];
    for (const table of tables) {
        try { parsed.push({ ...parseBerkeleyCountryTable(table.text, now), file: table.file }); }
        catch (error) { rejectedTables.push({ file: table.file, reason: error.message }); }
    }
    const release = parsed.map(table => table.release).sort().at(-1);
    const catalog = { version: 1, source: BERKELEY_COUNTRY_SOURCE, release, baseline: '1951-1980', countries: [] };
    const report = { source: BERKELEY_COUNTRY_SOURCE, sourceUrl: BERKELEY_COUNTRY_HREF, license: BERKELEY_COUNTRY_LICENSE, release,
        reference: 'Bundled CRU-CY country records', countries: [], rejectedTables };
    const files = new Map();
    const used = new Set();
    for (const cru of references) {
        const country = cru.country;
        const keys = (ALIASES[country.code] ? [ALIASES[country.code]] : [country.name, country.region]).map(nameKey);
        const matches = parsed.filter(table => table.release === release && keys.includes(nameKey(table.sourceRegion)));
        const item = { code: country.code, name: country.name, cru: { first: cru.records[0].month, last: cru.through, months: cru.records.length } };
        report.countries.push(item);
        if (matches.length !== 1) {
            item.decision = matches.length > 1 ? 'Ambiguous Berkeley Earth region' : 'No matching Berkeley Earth region';
            continue;
        }
        const { sourceRegion, normals, series, baselineMonths, first, through, file } = matches[0];
        const scope = BROADER_SCOPE[country.code];
        if (used.has(file)) throw new Error(`The Berkeley Earth table ${file} maps to more than one country.`);
        used.add(file);
        item.berkeley = { region: sourceRegion, file, first, last: through, months: series.length, baselineMonths, scope };
        item.comparison = compareCountry(matches[0], cru);
        if (REVIEW_SCOPE[country.code]) item.decision = REVIEW_SCOPE[country.code];
        else if (baselineMonths !== 360) item.decision = 'Incomplete 1951-1980 baseline';
        else if (through < cru.through || (through === cru.through && series.length < cru.records.length)) item.decision = 'CRU has more usable coverage';
        else {
            const snapshot = { version: 1, source: BERKELEY_COUNTRY_SOURCE, release, units: 'celsius', baseline: '1951-1980',
                country, sourceRegion, through, normals, series, scope };
            readCountrySnapshot(snapshot, now);
            const text = JSON.stringify(snapshot) + '\n';
            catalog.countries.push({ ...country, first, last: through, months: series.length, scope, hash: createHash('sha256').update(text).digest('hex') });
            files.set(country.code + '.json', text);
            item.decision = scope || series.length < cru.records.length ? 'Berkeley Earth option (CRU default)' : 'Berkeley Earth default';
        }
    }
    readCountryCatalog(catalog, BERKELEY_COUNTRY_SOURCE, now);
    return { catalog, files, report };
}

export function validateBerkeleyUpdate(next, previous, minimumCountries = 170) {
    const catalog = readCountryCatalog(next.catalog, BERKELEY_COUNTRY_SOURCE);
    if (catalog.countries.length < minimumCountries || next.files.size !== catalog.countries.length) {
        throw new Error('The Berkeley Earth release is incomplete; country files were not changed.');
    }
    if (!previous) return;
    readCountryCatalog(previous, BERKELEY_COUNTRY_SOURCE);
    const entries = new Map(catalog.countries.map(country => [country.code, country]));
    if (catalog.release < previous.release || previous.countries.some(old => {
        const country = entries.get(old.code);
        return !country || country.first > old.first || country.last < old.last || country.months < old.months
            || country.region !== old.region || country.scope !== old.scope;
    })) throw new Error('The Berkeley Earth release is older or has changed coverage; review before updating the bundle.');
}

async function readOptional(path) {
    try { return await readFile(path, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function writeChanged(path, text) {
    if (await readOptional(path) === text) return;
    await writeFile(path + '.next', text);
    await rename(path + '.next', path);
}

async function prepareBundle(input) {
    const names = (await readdir(input, { withFileTypes: true })).filter(file => file.isFile() && file.name.endsWith('-TAVG-monthly.txt'));
    if (!names.length) throw new Error('No Berkeley Earth monthly files found. Use the monthly folder from the downloaded archive.');
    const tables = [];
    for (const { name } of names) tables.push({ file: name, text: await readFile(join(input, name), 'utf8') });
    const catalog = readCountryCatalog(await readFile(join(COUNTRY_DIR, 'catalog.json'), 'utf8'));
    const references = [];
    for (const country of catalog.countries) references.push(readCountrySnapshot(await readFile(join(COUNTRY_DIR, country.code + '.json'), 'utf8')));
    const result = prepareBerkeleyCountries(tables, references);
    const catalogPath = join(BERKELEY_DIR, 'catalog.json');
    const previous = await readOptional(catalogPath);
    validateBerkeleyUpdate(result, previous && JSON.parse(previous));
    await mkdir(BERKELEY_DIR, { recursive: true });
    for (const [name, text] of result.files) await writeChanged(join(BERKELEY_DIR, name), text);
    await writeChanged(catalogPath, JSON.stringify(result.catalog) + '\n');
    await mkdir(REPORT_DIR, { recursive: true });
    const report = join(REPORT_DIR, 'comparison.json');
    await writeChanged(report, JSON.stringify(result.report, null, 2) + '\n');
    const defaults = result.report.countries.filter(country => country.decision === 'Berkeley Earth default').length;
    console.log(`Berkeley Earth ${result.catalog.release}: ${defaults} defaults, ${result.files.size - defaults} optional, `
        + `${references.length - result.files.size} CRU only. Comparison: ${report}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/prepare-berkeley-countries.mjs <path-to-monthly-folder>');
    prepareBundle(resolve(process.argv[2])).catch(error => { console.error(error.message); process.exitCode = 1; });
}
