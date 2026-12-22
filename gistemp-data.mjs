const regionNames = { GLB: 'GLOBAL', NH: 'N.HEMISPH.', SH: 'S.HEMISPH.' };
const tableUnits = 'Land-Ocean Temperature Index in 0.01 degrees Celsius';

export const GISTEMP_PREINDUSTRIAL_BASELINE = '1850\u20131900';
// NASA GISS estimate (January 2025): https://data.giss.nasa.gov/gistemp/faq/
export const GISTEMP_PREINDUSTRIAL_OFFSET = 0.19;

export function rebaseGistempToPreindustrial(data) {
    return data.map(entry => ({
        ...entry,
        anomalies: entry.anomalies.map(value => Number.isFinite(value) ? value + GISTEMP_PREINDUSTRIAL_OFFSET : value),
    }));
}

export function isGistempTable(text, region) {
    const header = text.trimStart().split('\n', 1)[0].trim().replace(/\s+/g, ' ');
    return Object.hasOwn(regionNames, region) && header === `${regionNames[region]} ${tableUnits} base period: 1951-1980`;
}

export function parseGISSData(text, region) {
    const native = region ? isGistempTable(text, region)
        : Object.keys(regionNames).some(key => isGistempTable(text, key));
    if (!native && region && region !== 'GLB') return [];

    // Headerless imports may contain decimal Celsius or integer hundredths. Infer
    // units from the whole table, not a possibly near-zero first January.
    let hundredths = native, decimals = false;
    const rows = [];
    for (const line of text.trim().split(/\r?\n/)) {
        const row = line.trim();
        if (!row || row.startsWith('#') || /^Year\s+Jan\b/i.test(row)) continue;
        if (!/^\d{4}\s/.test(row)) {
            if (native && !/^\d/.test(row)) continue;
            return [];
        }
        const [yearText, ...fields] = row.split(/\s+/);
        const year = Number(yearText);
        if (year <= (rows.at(-1)?.year ?? 0) || (!native && fields.length > 12)) return [];
        const anomalies = [];
        for (const field of fields.slice(0, 12)) {
            if (/^\*+$/.test(field)) break;
            if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(field)) return [];
            const value = Number(field);
            if (Math.abs(value) > 999) return [];
            if (Math.abs(value) > 10) hundredths = true;
            if (field.includes('.')) decimals = true;
            anomalies.push(value);
        }
        if (anomalies.length) rows.push({ year, anomalies });
    }
    if (hundredths && decimals) return [];
    return rows.map(({ year, anomalies }) => ({
        year, anomalies: hundredths ? anomalies.map(value => value * 0.01) : anomalies,
        fractions: anomalies.map((_, month) => month / 12)
    }));
}
