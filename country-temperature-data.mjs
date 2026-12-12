import { groupMonthlyTemperatures, monthlyTemperatureAnomalies } from './local-temperature-data.mjs';

export const COUNTRY_SOURCE = 'https://crudata.uea.ac.uk/cru/data/hrg/';
export const BERKELEY_COUNTRY_ID = 'berkeley-earth';
export const BERKELEY_COUNTRY_SOURCE = 'Berkeley Earth BEST-HR';
export const BERKELEY_COUNTRY_HREF = 'https://berkeleyearth.org/data/';
export const BERKELEY_COUNTRY_LICENSE = 'https://creativecommons.org/licenses/by-nc/4.0/';
export const BERKELEY_COUNTRY_CREDIT = BERKELEY_COUNTRY_SOURCE + ' (CC BY-NC 4.0)';
const CODE = /^[A-Z]{2}$/;
const RELEASE = /^4\.\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const SOURCE = 'CRU-CY';
const BASELINE = '1951-1980';
const DATA_PATH = './data/country-temperature/';
export const COUNTRY_CATALOG_URL = DATA_PATH + 'catalog.json';
const dataPath = source => source === BERKELEY_COUNTRY_SOURCE ? DATA_PATH + BERKELEY_COUNTRY_ID + '/' : DATA_PATH;
const monthKey = (year, month) => `${year}-${String(month + 1).padStart(2, '0')}`;
const monthOrdinal = month => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
const requestSignal = signal => signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);

function validBerkeleyRelease(release, now) {
    if (typeof release !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(release) || release > now.toISOString().slice(0, 10)) return false;
    const date = new Date(release + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === release;
}

function validateCountry(country) {
    if (!country || !CODE.test(country.code) || typeof country.name !== 'string' || !country.name.trim()
        || country.name.length > 100 || typeof country.region !== 'string' || !/^[A-Za-z0-9_+-]{1,100}$/.test(country.region)) {
        throw new Error('Invalid country metadata.');
    }
    return country;
}

export function parseCountryTable(text, expectedRegion, now = new Date()) {
    if (typeof text !== 'string' || text.length > 100000) throw new Error('Invalid CRU country table.');
    const lines = text.trimEnd().split(/\r?\n/);
    const metadata = lines[1]?.match(/^Country =\s*(.*?)\s*:\s*parameter =\s*Mean Temperature\s*:\s*Units = degrees Celsius\s*$/);
    const period = lines[2]?.match(/^Period = (\d{4})\.(\d{4}) : missing value = (-?\d+\.\d+) : format = \(i5,17f8\.1\)\s*$/);
    if (!lines[0]?.startsWith('Climatic Research Unit Country File created on ') || !metadata || !period
        || metadata[1] !== expectedRegion
        || lines[3]?.trim().split(/\s+/).join(' ') !== 'YEAR JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC MAM JJA SON DJF ANN') {
        throw new Error('Unexpected CRU country, variable, units, or table format.');
    }
    const first = Number(period[1]), last = Number(period[2]), missing = Number(period[3]);
    if (first !== 1901 || last < 1980 || last >= now.getUTCFullYear() || missing !== -999
        || lines.length !== last - first + 5) throw new Error('Incomplete or invalid CRU country period.');
    const records = [];
    for (let index = 4; index < lines.length; index++) {
        const fields = lines[index].trim().split(/\s+/);
        const year = first + index - 4;
        if (fields.length !== 18 || fields[0] !== String(year)
            || fields.slice(1).some(value => !/^-?\d+\.\d$/.test(value))) throw new Error('Invalid or unordered CRU year row.');
        for (let month = 0; month < 12; month++) {
            const mean = Number(fields[month + 1]);
            if (mean === missing) continue;
            if (mean < -100 || mean > 70) throw new Error('Invalid CRU monthly temperature.');
            records.push({ month: monthKey(year, month), mean });
        }
    }
    return { records, through: monthKey(last, 11) };
}

const validBerkeleyScope = scope => scope === undefined || (typeof scope === 'string' && /^includes [A-Za-z][A-Za-z ]{0,59}$/.test(scope));

function readBerkeleySnapshot(data, now) {
    if (!validBerkeleyRelease(data.release, now) || typeof data.sourceRegion !== 'string' || !data.sourceRegion.trim()
        || data.sourceRegion.length > 150 || typeof data.through !== 'string' || !MONTH.test(data.through) || data.through >= data.release.slice(0, 7)
        || !validBerkeleyScope(data.scope) || !Array.isArray(data.normals) || data.normals.length !== 12
        || !data.normals.every(value => Number.isFinite(value) && value >= -100 && value <= 70)
        || !Array.isArray(data.series) || data.series.length < 360
        || data.series.length > monthOrdinal(data.through) - monthOrdinal('1750-01') + 1) {
        throw new Error('Invalid Berkeley Earth country temperature file.');
    }
    const country = validateCountry(data.country);
    let previous = '', baselineMonths = 0;
    const records = data.series.map(row => {
        if (!Array.isArray(row) || row.length !== 3) throw new Error('Invalid Berkeley Earth monthly row.');
        const [month, anomaly, uncertainty] = row;
        if (typeof month !== 'string' || !MONTH.test(month) || month < '1750-01' || month <= previous || month > data.through
            || !Number.isFinite(anomaly) || !Number.isFinite(uncertainty) || uncertainty < 0
            || (anomaly === 0 && uncertainty === 0)) throw new Error('Invalid Berkeley Earth monthly row.');
        const mean = data.normals[Number(month.slice(5)) - 1] + anomaly;
        if (mean < -100 || mean > 70) throw new Error('Invalid Berkeley Earth monthly temperature.');
        if (month >= '1951-01' && month <= '1980-12') baselineMonths++;
        previous = month;
        return { month, mean, anomaly };
    });
    if (baselineMonths !== 360 || previous !== data.through) throw new Error('Invalid Berkeley Earth baseline or coverage.');
    return { ...data, records, location: { name: `${country.name} (${data.scope ?? 'country average'})` } };
}

export function readCountrySnapshot(text, now = new Date()) {
    const data = typeof text === 'string' ? JSON.parse(text) : text;
    if (data?.version !== 1 || data.units !== 'celsius' || data.baseline !== BASELINE) throw new Error('Invalid country temperature file.');
    if (data.source === BERKELEY_COUNTRY_SOURCE) return readBerkeleySnapshot(data, now);
    if (data.source !== SOURCE || !RELEASE.test(data.release) || !/^\d{10}$/.test(data.run)) throw new Error('Invalid country temperature file.');
    const country = validateCountry(data.country);
    const parsed = parseCountryTable(data.text, country.region, now);
    if (data.through !== parsed.through || !monthlyTemperatureAnomalies(parsed.records).length) {
        throw new Error('The country record does not have a complete 1951-1980 baseline.');
    }
    return { ...data, ...parsed, location: { name: `${country.name} (country average)` } };
}

export function parseCountryTemperatureData(text, display = 'anomaly') {
    try {
        const snapshot = readCountrySnapshot(text);
        if (snapshot.source !== BERKELEY_COUNTRY_SOURCE) return monthlyTemperatureAnomalies(snapshot.records, display);
        if (!['anomaly', 'temperature'].includes(display)) return [];
        return groupMonthlyTemperatures(snapshot.records, row => display === 'temperature' ? row.mean : row.anomaly);
    } catch { return []; }
}

export function readCountryCatalog(text, source = SOURCE, now = new Date()) {
    const data = typeof text === 'string' ? JSON.parse(text) : text;
    const berkeley = source === BERKELEY_COUNTRY_SOURCE;
    if (data?.version !== 1 || data.source !== source || data.baseline !== BASELINE
        || !(berkeley ? validBerkeleyRelease(data.release, now) : source === SOURCE && RELEASE.test(data.release) && /^\d{10}$/.test(data.run))
        || !Array.isArray(data.countries) || !data.countries.length || data.countries.length > 300) throw new Error('Invalid country catalog.');
    const codes = new Set();
    for (const country of data.countries) {
        validateCountry(country);
        const validPeriod = berkeley ? MONTH.test(country.first) && MONTH.test(country.last) && country.first >= '1750-01'
            && country.first <= '1951-01' && country.last >= '1980-12' && country.last < data.release.slice(0, 7)
            : country.first === '1901-01' && /^\d{4}-12$/.test(country.last)
                && Number(country.last.slice(0, 4)) >= 1980 && Number(country.last.slice(0, 4)) < now.getUTCFullYear();
        if (codes.has(country.code) || !validPeriod || (berkeley && !validBerkeleyScope(country.scope))
            || !Number.isInteger(country.months) || country.months < 360
            || country.months > monthOrdinal(country.last) - monthOrdinal(country.first) + 1
            || !/^[a-f0-9]{64}$/.test(country.hash)) throw new Error('Invalid country coverage in catalog.');
        codes.add(country.code);
    }
    return data;
}

export function findBerkeleyOption(country, catalog) {
    if (catalog?.source !== BERKELEY_COUNTRY_SOURCE) return null;
    const record = catalog.countries.find(candidate => candidate.code === country.code && candidate.region === country.region);
    if (!record || record.last < country.last || (record.last === country.last && record.months < country.months)) return null;
    return { record, optional: Boolean(record.scope) || record.months < country.months };
}

const searchKey = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const COUNTRY_ALIASES = { usa: 'US', uk: 'GB', britain: 'GB', czechrepublic: 'CZ', turkey: 'TR', ivorycoast: 'CI' };
export function findExactCountry(catalog, query) {
    const key = searchKey(query.trim());
    if (key.length < 2) return null;
    return catalog.countries.find(country => searchKey(country.name) === key || searchKey(country.region) === key
        || country.code.toLowerCase() === key || country.code === COUNTRY_ALIASES[key]) ?? null;
}

export function searchCountries(catalog, query) {
    const key = searchKey(query.trim());
    if (key.length < 2) return [];
    const exact = findExactCountry(catalog, query);
    return catalog.countries.filter(country => searchKey(country.name).includes(key)
        || searchKey(country.region).includes(key) || country.code.toLowerCase() === key || country.code === COUNTRY_ALIASES[key])
        .sort((a, b) => Number(b === exact) - Number(a === exact)
            || a.name.localeCompare(b.name)).slice(0, 8);
}

export function combineCountryPlaces(catalog, query, places) {
    const countries = catalog ? searchCountries(catalog, query) : [];
    const seen = new Set(countries.map(country => country.code));
    for (const place of places) {
        if (!place.isCountry) continue;
        const country = catalog?.countries.find(country => country.code === place.countryCode);
        if (country && !seen.has(country.code)) { countries.push(country); seen.add(country.code); }
    }
    return [...countries, ...places.filter(place => !place.isCountry)].slice(0, 8);
}

export async function fetchCountryCatalog({ source = SOURCE, signal, fetchImpl = fetch } = {}) {
    const response = await fetchImpl(dataPath(source) + 'catalog.json', { cache: 'no-store', signal: requestSignal(signal) });
    if (!response.ok) throw new Error('The country catalog is unavailable. Please try again later.');
    return readCountryCatalog(await response.json(), source);
}

export async function fetchCountryData(country, { source = SOURCE, signal, fetchImpl = fetch } = {}) {
    validateCountry(country);
    const response = await fetchImpl(dataPath(source) + `${country.code}.json`, { cache: 'no-store', signal: requestSignal(signal) });
    if (!response.ok) throw new Error('The country record is unavailable. Please try again later.');
    const text = await response.text();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    if (hash !== country.hash) throw new Error('Country data is being updated. Please retry shortly.');
    const snapshot = readCountrySnapshot(text);
    if (snapshot.source !== source || snapshot.country.code !== country.code || snapshot.country.region !== country.region
        || (source === BERKELEY_COUNTRY_SOURCE && snapshot.scope !== country.scope)
        || snapshot.records[0].month !== country.first || snapshot.through !== country.last
        || snapshot.records.length !== country.months) throw new Error('The source returned a different country record.');
    return snapshot;
}
