import { readFile, writeFile } from 'node:fs/promises';
import { buildEra5Snapshots, isEra5SnapshotRegression, parseEra5Data, parseEra5DailyData } from '../era5-data.mjs';

const source = 'https://sites.ecmwf.int/data/climatepulse/timeseries/csv';
const destination = new URL('../data/era5-temperature.json', import.meta.url);
const dailyDestination = new URL('../data/era5-daily.json', import.meta.url);
async function download(cadence) {
    const response = await fetch(`${source}/${cadence}/timeseries_era5_t2m_${cadence}_global.csv`,
        { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`ERA5 ${cadence} download failed: HTTP ${response.status}.`);
    return response.text();
}

const [monthly, daily] = await Promise.all([download('monthly'), download('daily')]);
const now = new Date();
const { monthly: snapshot, daily: dailySnapshot } = buildEra5Snapshots(monthly, daily, now);
const text = JSON.stringify(snapshot, null, 2) + '\n';
const dailyText = JSON.stringify(dailySnapshot, null, 2) + '\n';
const parsed = parseEra5Data(text, now);
if (!parsed.length || !parseEra5DailyData(dailyText, now).length) throw new Error('Invalid ERA5 snapshot; local files were not changed.');
const readPrevious = url => readFile(url, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
});
const previous = await readPrevious(destination);
const previousDaily = await readPrevious(dailyDestination);
if (previous && parseEra5Data(previous, now).length && isEra5SnapshotRegression(JSON.parse(previous), snapshot)) {
    throw new Error('ERA5 coverage regressed; local file was not changed.');
}
if (previousDaily && parseEra5DailyData(previousDaily, now).length && JSON.parse(previousDaily).through > dailySnapshot.through) {
    throw new Error('ERA5 daily coverage regressed; local files were not changed.');
}
if (text !== previous) await writeFile(destination, text);
if (dailyText !== previousDaily) await writeFile(dailyDestination, dailyText);
const months = Object.keys(snapshot.monthly);
const tip = parsed.at(-1).provisional;
console.log(`ERA5: ${months.length} published months through ${months.at(-1)}`
    + (tip ? `; provisional through ${tip.through}.` : '.'));
console.log(`ERA5 daily: ${dailySnapshot.anomalies.length} days through ${dailySnapshot.through}.`);
