import { BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, Quality,
  WebMOutputFormat } from './vendor/mediabunny/mediabunny.min.mjs';
import { getVideoBitrate, VIDEO_EXPORT_FPS } from './video-export.mjs';

export async function createFrameEncoder(canvas, signal) {
  signal.throwIfAborted();
  const { width, height } = canvas;
  const frameRate = VIDEO_EXPORT_FPS;
  const quality = new Quality({ bitrate: getVideoBitrate(width, height) });
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width, height, frameRate, quality });
  signal.throwIfAborted();
  if (!codec) throw new Error('No supported video encoder at this resolution. Try a smaller size or another browser.');

  const mp4 = codec === 'avc';
  const target = new BufferTarget();
  const format = mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat();
  const output = new Output({ target, format });
  let encodedFrames = 0;
  const source = new CanvasSource(canvas, {
    codec, quality, latencyMode: 'quality', keyFrameInterval: 0.5,
    onEncodedPacket() { encodedFrames++; },
  });
  output.addVideoTrack(source, { frameRate });
  const cancel = () => output.cancel().catch(() => {});
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await output.start();
    signal.throwIfAborted();
  } catch (error) {
    signal.removeEventListener('abort', cancel);
    await cancel();
    throw error;
  }

  return {
    addFrame(frameIndex) {
      signal.throwIfAborted();
      return source.add(frameIndex / frameRate, 1 / frameRate);
    },
    async finish(expectedFrames) {
      signal.throwIfAborted();
      await output.finalize();
      signal.removeEventListener('abort', cancel);
      signal.throwIfAborted();
      if (encodedFrames !== expectedFrames || !target.buffer?.byteLength) {
        throw new Error(`The encoder produced ${encodedFrames} of ${expectedFrames} frames. Try a smaller resolution or another browser.`);
      }
      return new Blob([target.buffer], { type: mp4 ? 'video/mp4' : 'video/webm' });
    },
  };
}
