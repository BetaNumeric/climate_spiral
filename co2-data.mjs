export const CO2_DATA_URL = 'https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_mm_mlo.txt';
export const CO2_BASELINE_PPM = 280;
export const CO2_RING_STEP_PPM = 50;
export const CO2_REFERENCE_RINGS_PPM = [330, 380, 430];

export function co2PpmToSpiralValue(ppm) {
    return (ppm - CO2_BASELINE_PPM) / CO2_RING_STEP_PPM;
}

export function spiralValueToCo2Ppm(spiralValue) {
    return CO2_BASELINE_PPM + (spiralValue * CO2_RING_STEP_PPM);
}

export function parseCO2MonthlyData(text) {
    const byYear = new Map();

    for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const [year, month, decimalYear, average, deseasonalized] = trimmed.split(/\s+/).map(Number);
        if (!Number.isInteger(year) || year < 1958 || year > 9999
            || !Number.isInteger(month) || month < 1 || month > 12
            || !Number.isFinite(decimalYear) || Math.abs(decimalYear - (year + (month - 0.5) / 12)) > 0.02
            || !Number.isFinite(average)) return [];
        const ppm = average > 0 ? average : deseasonalized;
        if (ppm == null || ppm <= 0) continue;
        if (!Number.isFinite(ppm) || ppm < CO2_BASELINE_PPM || ppm > 1000) return [];

        if (!byYear.has(year)) {
            byYear.set(year, { year, anomalies: [], displayValues: [], fractions: [] });
        }

        const entry = byYear.get(year);
        const fraction = (month - 1) / 12;
        if (fraction <= entry.fractions.at(-1)) return [];
        entry.anomalies.push(co2PpmToSpiralValue(ppm));
        entry.displayValues.push(ppm);
        entry.fractions.push(fraction);
    }

    return Array.from(byYear.values()).sort((a, b) => a.year - b.year);
}
