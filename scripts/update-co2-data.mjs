import { readFile, writeFile } from 'node:fs/promises';
import { CO2_DATA_URL, parseCO2MonthlyData } from '../co2-data.mjs';

const destination = new URL('../data/co2_mm_mlo.txt', import.meta.url);
const response = await fetch(CO2_DATA_URL, { signal: AbortSignal.timeout(60000) });
if (!response.ok) throw new Error('NOAA CO2 download failed: HTTP ' + response.status);
const text = await response.text();
const dates = input => parseCO2MonthlyData(input).flatMap(entry =>
    entry.fractions.map(fraction => Math.round((entry.year + fraction) * 12)));
const months = dates(text);
if (months[0] !== 1958 * 12 + 2 || months.some((month, i) => i > 0 && month !== months[i - 1] + 1)) {
    throw new Error('Invalid or incomplete NOAA Mauna Loa CO2 data; local file was not changed.');
}

const previous = await readFile(destination, 'utf8');
const lastMonth = months.at(-1);
if (lastMonth < (dates(previous).at(-1) ?? 0)) {
    throw new Error('NOAA returned an older CO2 series; local file was not changed.');
}

if (text !== previous) await writeFile(destination, text);
console.log('Mauna Loa CO2: ' + months.length + ' months through ' + Math.floor(lastMonth / 12)
    + '-' + String(lastMonth % 12 + 1).padStart(2, '0') + '.');
