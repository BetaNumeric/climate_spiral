import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { chooseSecondaryDataset, previousSecondaryDataset, chooseReadmeCameraPaths, getReadmePreviewTime,
  readmeVideoBitrate, updateEmbeddedPreview } from './readme-video.mjs';
import { configureReadmeVideo } from './configure-readme-video.mjs';
import { selectBrowserDataset } from './browser-dataset.mjs';
import browserTestHooks from './browser-test-hooks.cjs';
import { getDatasetByKey } from '../datasets.mjs';
import { getVideoLayout } from '../video-export.mjs';

const outputDirectory = 'readme-videos';
const baseUrl = process.env.README_VIDEO_BASE_URL || 'http://127.0.0.1:8765';
const month = new Date().toISOString().slice(0, 7);
const previous = previousSecondaryDataset(readFileSync('README.md', 'utf8'));
const secondary = chooseSecondaryDataset(previous, process.env.README_VIDEO_DATASET || null);
const cameraPaths = chooseReadmeCameraPaths();
const previewOnly = process.argv.includes('--preview-only');
const monthsPerFrameOverride = process.env.README_VIDEO_MONTHS_PER_FRAME === undefined
  ? (previewOnly ? 12 : null) : Number(process.env.README_VIDEO_MONTHS_PER_FRAME);
if (monthsPerFrameOverride !== null
    && (!Number.isInteger(monthsPerFrameOverride) || monthsPerFrameOverride < 1 || monthsPerFrameOverride > 12)) {
  throw new Error('README_VIDEO_MONTHS_PER_FRAME must be an integer from 1 to 12.');
}
mkdirSync(outputDirectory, { recursive: true });

async function checkDecodedFrame(page, cameraPath) {
  const duration = await page.evaluate(async () => {
    const video = document.createElement('video');
    video.id = 'readmeVideoFrameSource';
    video.hidden = true;
    video.muted = true;
    document.body.append(video);
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error('Could not decode the exported video.'));
      video.src = document.getElementById('videoDownload').href;
    });
    return video.duration;
  });
  const previewTime = cameraPath ? getReadmePreviewTime(duration, cameraPath) : null;
  return page.evaluate(async ({ previewTime, scene }) => {
    const video = document.getElementById('readmeVideoFrameSource');
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const results = [];
    let poster, embeddedPreview;
    const times = [Math.min(2, video.duration / 2), Math.max(0, video.duration - 0.3)];
    if (previewTime !== null) times.push(previewTime);
    for (const time of new Set(times)) {
      await new Promise((resolve, reject) => {
        video.onseeked = () => setTimeout(resolve, 100);
        video.onerror = () => reject(new Error('Could not seek in the exported video.'));
        video.currentTime = time;
      });
      context.drawImage(video, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let visiblePixels = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (Math.max(pixels[index], pixels[index + 1], pixels[index + 2]) > 30) visiblePixels++;
      }
      results.push(visiblePixels);
      if (time === previewTime) {
        const image = document.createElement('canvas');
        image.width = 1200;
        image.height = 630;
        const paint = image.getContext('2d', { alpha: false });
        const scaledWidth = scene.width * image.height / scene.height;
        paint.drawImage(canvas, scene.x, scene.y, scene.width, scene.height,
          (image.width - scaledWidth) / 2, 0, scaledWidth, image.height);
        poster = image.toDataURL('image/jpeg', 0.93).split(',')[1];
        const thumbnail = document.createElement('canvas');
        thumbnail.width = thumbnail.height = 360;
        const left = (image.width - image.height) / 2;
        thumbnail.getContext('2d').drawImage(image, left, 0, image.height, image.height, 0, 0, 360, 360);
        embeddedPreview = thumbnail.toDataURL('image/jpeg', 0.62);
      }
    }
    return { width: video.videoWidth, height: video.videoHeight, duration: video.duration, visiblePixels: results, poster, embeddedPreview };
  }, { previewTime, scene: getVideoLayout(1920, 1080, true).scene });
}

async function renderDataset(browser, datasetKey, cameraPath) {
  const context = await browser.newContext({
    acceptDownloads: true,
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 800 },
  });
  browserTestHooks.logBrowserErrors(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('#datasetSelect option[value="temperature"]').waitFor({ state: 'attached' });
    await page.click('#settingsBtn');
    if (datasetKey !== 'temperature') await selectBrowserDataset(page, datasetKey);
    await page.waitForFunction(title => {
      const dataset = document.getElementById('datasetTitle');
      const origin = document.getElementById('dataOrigin');
      const status = document.getElementById('fetchStatus');
      return dataset.textContent === title && origin.textContent.trim() === '(Local Data)'
        && status.textContent.trim() === 'Local Data';
    }, getDatasetByKey(datasetKey).title, { timeout: 60_000 });

    if (monthsPerFrameOverride !== null) {
      await page.locator('#speedSlider').evaluate((slider, speed) => {
        slider.value = String(speed);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }, monthsPerFrameOverride);
    }
    await page.click('#exportSettings > summary');
    await page.click('#videoAdvanced > summary');
    await configureReadmeVideo(page, cameraPath);

    const downloadPromise = page.waitForEvent('download', { timeout: 10 * 60_000 });
    await page.click('#videoExportBtn');
    const download = await downloadPromise;
    await page.waitForFunction(() => document.getElementById('videoExportStatus').textContent === 'Download started.');
    const { poster, embeddedPreview, ...preview } = await checkDecodedFrame(page, datasetKey === 'temperature' ? cameraPath : null);
    if (preview.width !== 1920 || preview.height !== 1080 || preview.duration < 2
        || preview.visiblePixels.some(count => count < 1000) || errors.length) {
      throw new Error(`Invalid ${datasetKey} render: ${JSON.stringify({ preview, errors })}`);
    }
    if (datasetKey === 'temperature') {
      if (!poster || !embeddedPreview) throw new Error('The global temperature render did not produce both previews.');
      const { html, worker } = updateEmbeddedPreview(
        readFileSync('index.html', 'utf8'), readFileSync('service-worker.js', 'utf8'), embeddedPreview);
      writeFileSync('social-preview.jpg', Buffer.from(poster, 'base64'));
      writeFileSync('index.html', html);
      writeFileSync('service-worker.js', worker);
      console.log('Updated the social preview and the embedded backup.');
    }
    if (previewOnly) return;

    const extension = download.suggestedFilename().split('.').at(-1);
    if (!['mp4', 'webm'].includes(extension)) throw new Error(`Unexpected video format: ${extension}`);
    const rawPath = join(outputDirectory, `${datasetKey}-raw.${extension}`);
    const finalPath = join(outputDirectory, `${datasetKey}.mp4`);
    await download.saveAs(rawPath);
    if (process.env.README_VIDEO_SKIP_TRANSCODE === '1') {
      if (extension !== 'mp4') throw new Error('Skipping transcoding requires an MP4 browser recording.');
      copyFileSync(rawPath, finalPath);
    } else {
      const bitrate = readmeVideoBitrate(preview.duration);
      execFileSync(process.env.README_VIDEO_FFMPEG || 'ffmpeg', [
        '-y', '-i', rawPath, '-an', '-vf', 'scale=1920:1080:flags=lanczos', '-r', '30', '-fps_mode', 'cfr',
        '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
        '-b:v', String(bitrate), '-maxrate', String(bitrate), '-bufsize', String(bitrate * 2),
        '-movflags', '+faststart', finalPath,
      ], { stdio: 'inherit' });
      const probe = JSON.parse(execFileSync('ffprobe', [
        '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,avg_frame_rate',
        '-show_entries', 'format=duration', '-of', 'json', finalPath,
      ], { encoding: 'utf8' }));
      const videoStream = probe.streams?.[0];
      if (videoStream?.width !== 1920 || videoStream?.height !== 1080
          || videoStream?.avg_frame_rate !== '30/1' || !(Number(probe.format?.duration) >= 2)) {
        throw new Error(`Unexpected ${datasetKey} MP4 format: ${JSON.stringify(probe)}`);
      }
    }
    const bytes = statSync(finalPath).size;
    if (process.env.README_VIDEO_SKIP_TRANSCODE !== '1' && bytes >= 9 * 1024 * 1024) {
      throw new Error(`${datasetKey} video exceeds the 9 MiB attachment budget.`);
    }
    console.log(`${datasetKey}: ${preview.duration.toFixed(1)}s, ${(bytes / 1024 / 1024).toFixed(1)} MiB`);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.README_VIDEO_BROWSER_CHANNEL ? { channel: process.env.README_VIDEO_BROWSER_CHANNEL } : {}),
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
try {
  await renderDataset(browser, 'temperature', previewOnly ? { ...cameraPaths.top, steps: cameraPaths.top.steps.slice(0, 1) } : cameraPaths.top);
  if (!previewOnly) {
    await renderDataset(browser, secondary.key, cameraPaths.bottom);
    writeFileSync(join(outputDirectory, 'selection.json'), JSON.stringify({ month, secondary, cameraPaths }, null, 2) + '\n');
  }
} finally {
  await browser.close();
}
