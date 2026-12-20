import { getDatasetByKey, hasRenderableData, hasUsableData, parseDatasetData } from './datasets.mjs';

const SUCCESS_COLOR = '#2ecc71';
const ERROR_COLOR = '#e74c3c';
const INVALID_DATA = 'Invalid Data';
const SPARSE_DATA = 'At least two connected observations are needed.';

export function createDatasetLoader({
    getActiveDatasetKey, onData, onStatus, onSource, localData, prepareBundled, onBundledError,
    getLocalTemperatureDisplay = () => 'anomaly',
    fetchData = fetch, timeoutMs = 30000
}) {
    let activeRequest = null;
    let committed = null;
    const current = () => committed?.key === getActiveDatasetKey() ? committed : null;

    function cancel() {
        activeRequest?.controller.abort();
        activeRequest = null;
    }

    function begin() {
        cancel();
        activeRequest = { key: getActiveDatasetKey(), controller: new AbortController() };
        return activeRequest;
    }

    function isCurrent(request) {
        return activeRequest === request && request.key === getActiveDatasetKey()
            && !request.controller.signal.aborted;
    }

    function finish(request) {
        if (activeRequest === request) activeRequest = null;
    }

    function tryApplyData(input, source, key = getActiveDatasetKey()) {
        if (key !== getActiveDatasetKey()) return INVALID_DATA;
        const display = key === 'local' ? getLocalTemperatureDisplay() : undefined;
        let data;
        try { data = parseDatasetData(input, key, display); }
        catch { return INVALID_DATA; }
        if (!hasUsableData(data)) return INVALID_DATA;
        if (!hasRenderableData(data, getDatasetByKey(key).preserveMonthlyGaps)) return SPARSE_DATA;
        const record = { key, input, data, display, source };
        if (!onData(record)) return INVALID_DATA;
        if (key === getActiveDatasetKey()) committed = record;
        return null;
    }

    function readCurrentData() {
        const record = current();
        if (!record) return [];
        if (record.key === 'local') {
            const display = getLocalTemperatureDisplay();
            if (display !== record.display) {
                record.data = parseDatasetData(record.input, record.key, display);
                record.display = display;
            }
        }
        return record.data;
    }

    async function fetchText(url, request, timed = false) {
        request.controller.signal.throwIfAborted();
        const controller = new AbortController();
        const abort = () => controller.abort(request.controller.signal.reason);
        request.controller.signal.addEventListener('abort', abort, { once: true });
        // A timeout belongs to one HTTP request, not the session: the proxy can still retry.
        const timer = timed ? setTimeout(() => controller.abort(), timeoutMs) : null;
        try {
            const response = await fetchData(url, { cache: 'no-store', signal: controller.signal });
            if (!response.ok) throw new Error('Fetch failed: ' + response.status);
            const text = await response.text();
            controller.signal.throwIfAborted();
            return text;
        } finally {
            clearTimeout(timer);
            request.controller.signal.removeEventListener('abort', abort);
        }
    }

    async function loadBundled({ loadLocalSnapshot } = {}) {
        const request = begin();
        const publishedLocal = request.key === 'local' && loadLocalSnapshot;
        try {
            if (prepareBundled) await prepareBundled(request.key, url => fetchText(url, request, true));
            if (!isCurrent(request)) return;
            if (request.key === 'local' && !publishedLocal) return await localData.activate();
            onStatus('Loading data...');
            const input = publishedLocal
                ? await publishedLocal(request.controller.signal)
                : await fetchText(getDatasetByKey(request.key).localPath, request, true);
            if (!isCurrent(request)) return;
            const error = tryApplyData(input, publishedLocal ? 'Published Snapshot' : 'Local Data', request.key);
            if (error) throw new Error(error);
            if (isCurrent(request)) onStatus('Local Data', SUCCESS_COLOR, 3000);
        } catch (error) {
            if (!isCurrent(request)) return;
            const message = publishedLocal && error.name !== 'TypeError' ? error.message : 'Data unavailable';
            onStatus(message, ERROR_COLOR);
            onBundledError?.(message);
            if (!current()) onSource('Load File / Fetch');
        } finally {
            finish(request);
        }
    }

    async function fetchLatest() {
        const request = begin();
        try {
            if (request.key === 'local') return await localData.refresh();
            const dataset = getDatasetByKey(request.key);
            onStatus('Fetching ' + dataset.title + '...');
            const directUrl = dataset.snapshotOnly ? dataset.localPath
                : typeof dataset.remoteUrl === 'function' ? dataset.remoteUrl() : dataset.remoteUrl;
            for (const proxy of dataset.snapshotOnly ? [false] : [false, true]) {
                try {
                    const fetchSource = url => fetchText(
                        proxy ? 'https://corsproxy.io/?' + encodeURIComponent(url) : url, request, true);
                    const text = await (dataset.fetchRemote ? dataset.fetchRemote(fetchSource) : fetchSource(directUrl));
                    if (!isCurrent(request)) return;
                    const source = dataset.snapshotOnly ? 'Published Snapshot' : dataset.sourceLabel + (proxy ? ' via proxy' : ' direct');
                    const error = tryApplyData(text, source, request.key);
                    if (error) throw new Error(error);
                    if (isCurrent(request)) onStatus('Success!', SUCCESS_COLOR, 3000);
                    return;
                } catch {
                    if (!isCurrent(request)) return;
                    const failed = proxy || dataset.snapshotOnly;
                    onStatus(failed ? 'Fetch Failed' : 'Trying Proxy...', failed ? ERROR_COLOR : undefined);
                }
            }
        } finally {
            finish(request);
        }
    }

    async function loadFile(file) {
        const request = begin();
        try {
            let text;
            try { text = await file.text(); }
            catch {
                if (isCurrent(request)) onStatus('Read Failed', ERROR_COLOR);
                return;
            }
            if (!isCurrent(request)) return;
            if (request.key === 'local') return await localData.importSnapshot(text);
            const error = tryApplyData(text, 'User File', request.key);
            if (isCurrent(request)) onStatus(error ?? 'User File',
                error ? ERROR_COLOR : SUCCESS_COLOR, error ? 0 : 3000);
        } finally {
            finish(request);
        }
    }

    return {
        get current() { return current(); },
        clear() { committed = null; },
        tryApplyData, readCurrentData, loadBundled, fetchLatest, loadFile, cancel
    };
}
