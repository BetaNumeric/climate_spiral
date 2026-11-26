import dsv from './vendor/d3-dsv/dsv.mjs';

export const ERA5_SOURCE_URL = 'https://pulse.climate.copernicus.eu/';
export const ERA5_BASELINE = '1991-2020';
const SOURCE = 'Copernicus Climate Pulse / ERA5';
const FIRST_MONTH = 1940 * 12;
const DAY_MS = 86400000;
const FIRST_DAY = Date.UTC(1940, 0, 1);
const { parseRows } = dsv(',');

const monthKey = ordinal => `${Math.floor(ordinal / 12)}-${String(ordinal % 12 + 1).padStart(2, '0')}`;
const monthLength = ordinal => new Date(Date.UTC(Math.floor(ordinal / 12), ordinal % 12 + 1, 0)).getUTCDate();
// The previous month end is the start of this month's span.
const monthEndFraction = (month, day, daysInMonth) => (month - 1 + day / daysInMonth) / 12;
const utcMonth = date => date.getUTCFullYear() * 12 + date.getUTCMonth();
const validAnomaly = value => Number.isFinite(value) && Math.abs(value) <= 5;
const dayKey = offset => new Date(FIRST_DAY + offset * DAY_MS).toISOString().slice(0, 10);

function readCsv(text, cadence, now) {
    text = text.trim();
    if (!text.startsWith(`# Title: ERA5 ${cadence} 2m temperature, Global domain`)
        || !text.includes(`# Reference period: ${ERA5_BASELINE}`)) {
        throw new Error(`Unexpected ERA5 ${cadence} product or baseline.`);
    }
    const [header, ...rows] = parseRows(text.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#')).join('\n'));
    const dateColumn = header?.indexOf('date') ?? -1;
    const anomalyColumn = header?.indexOf('anom_1991_2020') ?? -1;
    if (dateColumn < 0 || anomalyColumn < 0 || !rows.length) throw new Error(`Missing ERA5 ${cadence} columns or records.`);

    const monthly = cadence === 'monthly';
    const today = now.toISOString().slice(0, 10);
    const limit = monthly ? `${today.slice(0, 7)}-01` : today;
    return rows.map((row, i) => {
        const date = row[dateColumn];
        const expected = monthly ? `${monthKey(FIRST_MONTH + i)}-01`
            : dayKey(i);
        const anomaly = Number(row[anomalyColumn]);
        if (row.length !== header.length || date !== expected || date >= limit
            || !row[anomalyColumn]?.trim() || !validAnomaly(anomaly)) {
            throw new Error(`Invalid or missing ERA5 ${cadence} record for ${expected}.`);
        }
        return { month: date.slice(0, 7), anomaly };
    });
}

export function buildEra5Snapshots(monthlyText, dailyText, now = new Date()) {
    const published = readCsv(monthlyText, 'monthly', now);
    const daily = readCsv(dailyText, 'daily', now);
    if (daily.at(-1).month < published.at(-1).month) throw new Error('ERA5 daily coverage ends before the monthly series.');
    const month = monthKey(FIRST_MONTH + published.length);
    // Stop at the first unpublished month even if the daily feed has entered the next month.
    const dailyAnomalies = daily.filter(record => record.month === month).map(record => record.anomaly);
    const metadata = { version: 1, source: SOURCE, baseline: ERA5_BASELINE };
    return {
        monthly: { ...metadata, monthly: Object.fromEntries(published.map(record => [record.month, record.anomaly])),
            monthToDate: dailyAnomalies.length ? { month, dailyAnomalies } : null },
        daily: { ...metadata, through: dayKey(daily.length - 1), anomalies: daily.map(record => record.anomaly) },
    };
}

export function parseEra5Data(text, now = new Date()) {
    let snapshot;
    try { snapshot = JSON.parse(text); } catch { return []; }
    if (snapshot?.version !== 1 || snapshot.source !== SOURCE || snapshot.baseline !== ERA5_BASELINE
        || !snapshot.monthly || typeof snapshot.monthly !== 'object' || Array.isArray(snapshot.monthly)) return [];
    const published = Object.entries(snapshot.monthly);
    const nextMonth = FIRST_MONTH + published.length;
    if (published.length < 2 || nextMonth > utcMonth(now) || published.some(([month, anomaly], i) =>
        month !== monthKey(FIRST_MONTH + i) || !validAnomaly(anomaly))) return [];

    const years = [];
    const append = (ordinal, anomaly) => {
        const year = Math.floor(ordinal / 12);
        if (years.at(-1)?.year !== year) years.push({ year, anomalies: [], fractions: [] });
        years.at(-1).anomalies.push(anomaly);
        years.at(-1).fractions.push(ordinal % 12 / 12);
    };
    published.forEach(([, anomaly], i) => append(FIRST_MONTH + i, anomaly));
    if (snapshot.monthToDate !== null) {
        const { month, dailyAnomalies } = snapshot.monthToDate ?? {};
        const daysInMonth = monthLength(nextMonth);
        if (month !== monthKey(nextMonth) || !Array.isArray(dailyAnomalies)
            || !dailyAnomalies.length || dailyAnomalies.length > daysInMonth
            || !dailyAnomalies.every(validAnomaly)) return [];
        const days = dailyAnomalies.length;
        const through = `${month}-${String(days).padStart(2, '0')}`;
        if (through >= now.toISOString().slice(0, 10)) return [];
        append(nextMonth, dailyAnomalies.reduce((sum, value) => sum + value, 0) / days);
        const entry = years.at(-1);
        entry.fractions[entry.fractions.length - 1] = monthEndFraction(nextMonth % 12, days, daysInMonth);
        entry.provisional = { through, days, daysInMonth };
    }
    return years;
}

export function isEra5SnapshotRegression(previous, next) {
    if (Object.keys(next.monthly).length < Object.keys(previous.monthly).length) return true;
    const tip = previous.monthToDate;
    if (!tip || Object.hasOwn(next.monthly, tip.month)) return false;
    return next.monthToDate?.month !== tip.month || next.monthToDate.dailyAnomalies.length < tip.dailyAnomalies.length;
}

export function parseEra5DailyData(text, now = new Date()) {
    let snapshot;
    try { snapshot = JSON.parse(text); } catch { return []; }
    if (snapshot?.version !== 1 || snapshot.source !== SOURCE || snapshot.baseline !== ERA5_BASELINE
        || !Array.isArray(snapshot.anomalies) || snapshot.anomalies.length < 2
        || FIRST_DAY + (snapshot.anomalies.length - 1) * DAY_MS >= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
        || snapshot.through !== dayKey(snapshot.anomalies.length - 1) || !snapshot.anomalies.every(validAnomaly)) return [];
    const years = [];
    snapshot.anomalies.forEach((value, i) => {
        const date = new Date(FIRST_DAY + i * DAY_MS);
        const year = date.getUTCFullYear(), month = date.getUTCMonth();
        if (years.at(-1)?.year !== year) years.push({ year, anomalies: [], fractions: [] });
        years.at(-1).anomalies.push(value);
        years.at(-1).fractions.push(monthEndFraction(month, date.getUTCDate(), monthLength(year * 12 + month)));
    });
    return years;
}

export function getEra5CalendarDate(decimalYear) {
    const ordinal = Math.ceil(decimalYear * 12 - 1e-6);
    const year = Math.floor(ordinal / 12), month = ordinal % 12;
    const progress = (decimalYear - year) * 12 - month + 1;
    return { year, month, day: Math.round(progress * monthLength(ordinal)) };
}

export function getEra5DayOffset(decimalYear, years = 0) {
    const { year, month, day } = getEra5CalendarDate(decimalYear);
    const target = year + years;
    return (Date.UTC(target, month, Math.min(day, monthLength(target * 12 + month))) - FIRST_DAY) / DAY_MS;
}
