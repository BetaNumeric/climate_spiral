import { getDatasetByKey } from './datasets.mjs';
import { CAMERA_VIEWS } from './camera-controller.mjs';
import { BERKELEY_COUNTRY_ID, BERKELEY_COUNTRY_SOURCE, fetchCountryCatalog, fetchCountryData } from './country-temperature-data.mjs';
import { fetchStationCatalog, fetchStationData } from './station-temperature-data.mjs';

const COLOR_MODES = new Set(['value', 'year', 'seasonal', 'annual', 'single']);
const DEFAULT_BACKGROUND = '#050505';
const DEFAULT_LINE_COLOR = '#d7e3ea';
const hexColor = (value, fallback) => /^#?[a-f\d]{6}$/i.test(value ?? '')
    ? '#' + value.replace(/^#/, '').toLowerCase() : fallback;

export function getEmbeddableDataset(key) {
    const dataset = getDatasetByKey(key);
    return dataset?.localPath ? dataset : undefined;
}

function normalize(config) {
    const mode = config.mode === 'full' ? 'full' : 'spiral';
    let local;
    if (config.dataset === 'local') {
        const display = config.display === 'temperature' ? 'temperature' : 'anomaly';
        if (!config.station && /^[A-Z]{2}$/.test(config.country ?? '')) local = { country: config.country, display,
            ...(config.countrySource === BERKELEY_COUNTRY_ID && { countrySource: BERKELEY_COUNTRY_ID }) };
        if (!config.country && /^[A-Z]{2}[A-Z0-9]{9}$/.test(config.station ?? '')) local = { station: config.station, display };
    }
    const dataset = local ? getDatasetByKey('local') : getEmbeddableDataset(config.dataset) ?? getDatasetByKey('temperature');
    let color = COLOR_MODES.has(config.color) ? config.color : 'value';
    if (dataset.cadence === 'daily' && (color === 'seasonal' || color === 'annual')) color = 'value';
    return {
        mode,
        dataset: dataset.id,
        ...(local && { local }),
        layout: config.layout === 'graph' ? 'graph' : 'spiral',
        view: Object.hasOwn(CAMERA_VIEWS, config.view) ? config.view : 'top',
        color,
        lineColor: hexColor(config.lineColor, DEFAULT_LINE_COLOR),
        background: config.background === 'transparent' ? 'transparent' : hexColor(config.background, DEFAULT_BACKGROUND),
        play: config.play === true,
        controls: mode === 'full' || config.controls !== false,
        annotations: config.annotations !== false
    };
}

export function readEmbedConfig(search) {
    const params = new URLSearchParams(search);
    const mode = params.get('embed');
    if (mode !== '1' && mode !== 'full') return null;
    return normalize({
        mode,
        dataset: params.get('dataset'),
        country: params.get('country'),
        countrySource: params.get('countrySource'),
        station: params.get('station'),
        display: params.get('display'),
        layout: params.get('layout'),
        view: params.get('view'),
        color: params.get('color'),
        lineColor: params.get('lineColor'),
        background: params.get('background'),
        play: params.get('play') === '1',
        controls: params.get('controls') !== '0',
        annotations: params.get('annotations') !== '0'
    });
}

export async function fetchEmbedLocation(local, signal) {
    if (local.country) {
        const source = local.countrySource === BERKELEY_COUNTRY_ID ? BERKELEY_COUNTRY_SOURCE : undefined;
        const catalog = await fetchCountryCatalog({ source, signal });
        const country = catalog.countries.find(record => record.code === local.country);
        if (!country) throw new Error('This country average is not available.');
        return fetchCountryData(country, { source, signal });
    }
    const catalog = await fetchStationCatalog({ signal });
    const station = catalog.stations.find(record => record.id === local.station);
    if (!station) throw new Error('This weather station is not available.');
    return fetchStationData(station, { signal });
}

export function getEmbedLocationName(snapshot) {
    const country = snapshot.country && (snapshot.scope ? snapshot.location.name : snapshot.country.name);
    return (country ?? snapshot.station?.name)?.replaceAll('_', ' ');
}

const escapeAttribute = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function buildEmbedCode(pageUrl, options) {
    const config = normalize(options);
    if (config.dataset !== options.dataset) throw new Error('Choose a public dataset, weather station, or country average to embed.');
    const { width = 640, height = 480 } = options;
    if (![width, height].every(size => Number.isInteger(size) && size >= 128 && size <= 3840)) {
        throw new Error('Use whole pixel dimensions from 128 to 3840.');
    }
    const url = new URL('./', pageUrl);
    url.search = new URLSearchParams({
        embed: config.mode === 'full' ? 'full' : '1',
        dataset: config.dataset, layout: config.layout, view: config.view, color: config.color,
        ...config.local,
        ...(config.color === 'single' && { lineColor: config.lineColor.slice(1) }),
        background: config.background.replace(/^#/, ''),
        play: Number(config.play), ...(config.mode !== 'full' && { controls: Number(config.controls) }),
        annotations: Number(config.annotations)
    }).toString();
    const name = config.local ? options.locationName || 'Local Temperature' : getEmbeddableDataset(config.dataset).title;
    const title = name + ' | Climate Spiral';
    return [
        '<iframe',
        '  src="' + escapeAttribute(url.href) + '"',
        '  title="' + escapeAttribute(title) + '"',
        '  loading="lazy"',
        `  width="${width}" height="${height}"`,
        `  style="display: block; width: 100%; max-width: ${width}px; height: auto; aspect-ratio: ${width} / ${height}; border: 0;">`,
        '</iframe>'
    ].join('\n');
}
