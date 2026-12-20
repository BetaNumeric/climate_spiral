function logBrowserErrors(context) {
  context.on('weberror', event => console.error(event.error()));
  context.on('requestfailed', request => {
    if (request.resourceType() === 'script') console.error(request.url(), request.failure()?.errorText);
  });
}

async function installVideoSessionHook(page) {
  await page.route('**/video-controller.mjs', async route => {
    const response = await route.fetch();
    const source = (await response.text()).replaceAll('\r\n', '\n');
    const marker = '    return {\n        setupUI,';
    if (!source.includes(marker)) throw new Error('Video controller test hook marker is missing.');
    await route.fulfill({ response, body: source.replace(marker, `    return {
        get testRecording() { return videoExport; },
        get testPreview() { return videoPreview; },
        async captureTestFrame(index, { skip = false } = {}) {
            const session = videoExport;
            setVideoExportPaused(true);
            while (session?.encoding) await new Promise(resolve => setTimeout(resolve, 0));
            if (!session?.encoder || videoExport !== session) throw new Error('No active video encoder');
            // Only tests that cancel the file can skip encoded frames.
            if (skip) session.frameIndex = index;
            if (session.frameIndex > index) throw new Error('Target frame has already been encoded');
            const addFrame = session.encoder.addFrame;
            session.encoder.addFrame = frame => {
                const write = addFrame(frame);
                if (frame === index) {
                    session.encoder.addFrame = addFrame;
                    setVideoExportPaused(true);
                }
                return write;
            };
            setVideoExportPaused(false);
            return index + 1;
        },
        setupUI,`) });
  });
}

module.exports = { installVideoSessionHook, logBrowserErrors };
