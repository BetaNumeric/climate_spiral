import test from 'node:test';
import assert from 'node:assert/strict';
import { VIDEO_EXPORT_FPS, getVideoDimensions, getVideoFramePlan, getVideoFrameTiming,
  getVideoLayout, getVideoOrbitFrame, getVideoGraphHalfHeight, getVideoBitrate, DEFAULT_VIDEO_CAMERA_PATH,
  DEFAULT_VIDEO_MOVE_SECONDS, MAX_VIDEO_PATH_STEPS, getVideoDatasetTitle, getVideoOverheadFraming } from '../video-export.mjs';
import { graphLayout, unrollFrame, unrollPolar } from '../spiral-layout.mjs';

test('one overhead scale covers the whole fold and its holds without affecting other views', () => {
  const layout = graphLayout(5, 20);
  const margin = 3;
  const spiral = { layout: 0, polar: 0, azimuth: 0 };
  const graph = { ...spiral, layout: 1 };
  const front = { ...graph, polar: Math.PI / 2 };
  for (const aspect of [9 / 16, 1, 16 / 9]) {
    const base = 23 / Math.min(1, aspect);
    const views = [spiral, spiral, graph, graph, front, graph];
    const heights = getVideoOverheadFraming(views, aspect, layout, margin, base);
    const [fit] = heights;
    assert.deepEqual(heights, [fit, fit, fit, fit, null, null]);
    assert.deepEqual(getVideoOverheadFraming([...views].reverse(), aspect, layout, margin, base), [...heights].reverse());
    assert.deepEqual(getVideoOverheadFraming([graph, graph], aspect, layout, margin, base), [null, null]);
    const orbit = getVideoOrbitFrame(34, 20, aspect).visibleHalfHeight;
    assert.ok(fit >= base && fit < orbit);
    for (let step = 0; step <= 50; step++) {
      const mix = step / 50;
      const frame = unrollFrame(mix, layout);
      for (let sample = 0; sample <= 120; sample++) {
        const { x, z } = unrollPolar(20, sample / 120, mix, layout);
        assert.ok(Math.abs(x + frame.x) + 2.9 <= fit * aspect);
        assert.ok(Math.abs(z + frame.z) + 2.9 <= fit);
      }
    }
  }
});

const move = seconds => ({ type: 'view', seconds });

test('default camera path draws top-down and holds before and after its two-second front move', () => {
  assert.equal(DEFAULT_VIDEO_CAMERA_PATH.start, 'spiral-top');
  assert.deepEqual(DEFAULT_VIDEO_CAMERA_PATH.steps.map(step => step.type === 'pause' ? 'pause' : step.view),
    ['pause', 'spiral-front', 'pause']);
  assert.equal(DEFAULT_VIDEO_MOVE_SECONDS, 2);
  const plan = getVideoFramePlan(120, 7,
    DEFAULT_VIDEO_CAMERA_PATH.steps.map(step => ({ type: step.type, seconds: step.seconds ?? DEFAULT_VIDEO_MOVE_SECONDS })));
  assert.deepEqual(plan.stepFrames, [30, 60, 30]);
  assert.equal(plan.turnFrames, 120);
});

test('video presets use fixed encoder-friendly dimensions', () => {
  for (const [preset, expected] of Object.entries({
    '1080p': [1920, 1080], portrait: [1080, 1920], square: [1080, 1080],
  })) assert.deepEqual(getVideoDimensions(preset), expected);
  assert.deepEqual(getVideoDimensions('window', 0, 0, 3840, 2160), [1920, 1080]);
  assert.deepEqual(getVideoDimensions('window', 0, 0, 391, 845), [390, 844]);
});

test('custom resolution allows square 4K and validates each dimension', () => {
  assert.deepEqual(getVideoDimensions('custom', 3840, 2160), [3840, 2160]);
  assert.deepEqual(getVideoDimensions('custom', 3840, 3840), [3840, 3840]);
  assert.deepEqual(getVideoDimensions('custom', 720, 1280), [720, 1280]);
  for (const [width, height] of [[1919, 1080], [0, 1080], [NaN, 1080], [1280, 127], [1280, Infinity], [128.5, 720], [3842, 2160], [2160, 3842]]) {
    assert.throws(() => getVideoDimensions('custom', width, height));
  }
  assert.throws(() => getVideoDimensions('unknown'));
  assert.throws(() => getVideoDimensions('720p'));
});

test('landscape and square layouts keep the legend outside the scene', () => {
  assert.deepEqual(getVideoLayout(1920, 1080, false), {
    title: null, scene: { x: 0, y: 0, width: 1920, height: 1080 }, legend: null, placement: 'none',
  });

  const landscape = getVideoLayout(1920, 1080, true);
  assert.equal(landscape.placement, 'side');
  assert.equal(landscape.scene.height, 1080);
  assert.ok(landscape.legend.x >= landscape.scene.x + landscape.scene.width);
  assert.equal(getVideoLayout(1200, 1080, true).placement, 'side');

  const square = getVideoLayout(1080, 1080, true);
  assert.equal(square.placement, 'below');
  assert.ok(square.legend.y >= square.scene.y + square.scene.height);
  assert.ok(square.legend.y + square.legend.height <= 1080);
});

test('portrait scene extends behind the legend readout but stops at the bar', () => {
  for (const [width, height] of [[1080, 1920], [2160, 3840], [360, 640]]) {
    for (const includeTitle of [false, true]) {
      const { scene, title, legend, placement } = getVideoLayout(width, height, true, includeTitle);
      assert.equal(placement, 'overlay');
      assert.equal(scene.y, title?.height ?? 0);
      assert.equal(scene.y + scene.height, legend.barY);
      assert.ok(legend.y < legend.barY && legend.barY < legend.y + legend.height);
      assert.equal(height - legend.y - legend.height, Math.max(12, Math.round(width * 0.035)));
    }
  }
});

test('local video titles use the place name and retain country coverage notes', () => {
  assert.equal(getVideoDatasetTitle('Global Temperature'), 'Global Temperature');
  assert.equal(getVideoDatasetTitle('Local Temperature', { location: { name: 'Berlin_Tegel' } }), 'Berlin Tegel Temperature');
  assert.equal(getVideoDatasetTitle('Local Temperature', {
    country: { name: 'Germany' }, location: { name: 'Germany (country average)' }
  }), 'Germany Temperature');
  assert.equal(getVideoDatasetTitle('Local Temperature', {
    country: { name: 'Denmark' }, location: { name: 'Denmark (includes Greenland)' }, scope: 'includes Greenland'
  }), 'Denmark Temperature (includes Greenland)');
});

test('video title works independently of the legend at each orientation', () => {
  for (const [width, height] of [[1080, 1920], [1920, 1080], [1080, 1080]]) {
    const titled = getVideoLayout(width, height, false, true);
    assert.equal(titled.legend, null);
    assert.ok(titled.title.height > 0);
    assert.equal(titled.scene.y, titled.title.height);
    assert.equal(titled.scene.y + titled.scene.height, height);
    const both = getVideoLayout(width, height, true, true);
    assert.ok(both.legend.y >= titled.title.height);
    assert.equal(getVideoLayout(width, height, true).title, null);
  }
});

test('daily playback advances by whole days and finishes at the last observation', () => {
  const plan = getVideoFramePlan(31739, 60, [], 'daily');
  assert.equal(plan.drawSteps, Math.ceil(31738 / 60));
  assert.equal(getVideoFrameTiming(plan.startHoldFrames, plan).observationIndex, 60);
  assert.equal(getVideoFrameTiming(plan.totalFrames - 1, plan).observationIndex, 31738);
  assert.throws(() => getVideoFramePlan(31739, 121, [], 'daily'), /120 days/);
});

test('fixed orbit framing contains the scene at every angle without zooming or dollying', () => {
  for (const aspect of [16 / 9, 1, 9 / 16]) {
    for (const fov of [null, 45]) {
      const radius = 22;
      const halfHeight = 26;
      const frame = getVideoOrbitFrame(radius, halfHeight, aspect, fov);
      for (let angle = 0; angle <= Math.PI / 2; angle += 0.01) {
        assert.ok(frame.visibleHalfHeight >= radius * Math.cos(angle) + halfHeight * Math.sin(angle));
        assert.ok(frame.visibleHalfHeight * aspect >= radius);
      }
      if (fov !== null) {
        const halfFov = Math.atan(Math.tan(fov * Math.PI / 360) * Math.min(1, aspect));
        assert.ok(frame.distance * Math.sin(halfFov) >= Math.hypot(radius, halfHeight));
      }
      assert.ok(frame.far > frame.distance + Math.hypot(radius, halfHeight));
    }
  }
  const normal = getVideoOrbitFrame(22, 26, 16 / 9);
  const enlarged = getVideoOrbitFrame(22, 26, 16 / 9, null, 1.12);
  assert.ok(enlarged.visibleHalfHeight < normal.visibleHalfHeight);
  assert.equal(enlarged.distance, normal.distance);
  assert.ok(getVideoOrbitFrame(22, 26, 16 / 9, 45, 1.12).distance
    < getVideoOrbitFrame(22, 26, 16 / 9, 45).distance);
  assert.throws(() => getVideoOrbitFrame(22, 26, 16 / 9, null, 0));
});

test('portrait orthographic framing fits horizontal width separately from the vertical envelope', () => {
  for (const includeLegend of [false, true]) {
    const { scene } = getVideoLayout(1080, 1920, includeLegend);
    const aspect = scene.width / scene.height;
    const radius = 30, halfHeight = 18, scale = 1.28, projectedWidth = 14;
    const portrait = getVideoOrbitFrame(radius, halfHeight, aspect, null, scale, projectedWidth);
    const landscape = getVideoOrbitFrame(radius, halfHeight, 16 / 9, null, scale, projectedWidth);
    assert.equal(portrait.visibleHalfHeight, landscape.visibleHalfHeight,
      'a narrow frame should not shrink a view whose width already fits');
    assert.ok(portrait.visibleHalfHeight * aspect >= projectedWidth);
    const widerProjection = getVideoOrbitFrame(radius, halfHeight, aspect, null, scale, 25);
    assert.equal(widerProjection.visibleHalfHeight, 25 / aspect);
    assert.equal(widerProjection.distance, portrait.distance, 'orthographic framing does not change orbit distance');
    assert.deepEqual(getVideoOrbitFrame(radius, halfHeight, aspect, 45, scale, projectedWidth),
      getVideoOrbitFrame(radius, halfHeight, aspect, 45, scale));
  }
});

test('unwrapped video framing uses the projected graph at each camera angle', () => {
  const graph = { halfWidth: 20, halfDepth: 8, halfHeight: 18, axisHalfHeight: 22 };
  const aspect = 1080 / 1421;
  const atTop = getVideoGraphHalfHeight(graph, aspect, 0, 0);
  assert.equal(atTop, getVideoGraphHalfHeight({ ...graph, halfHeight: 40, axisHalfHeight: 44 }, aspect, 0, 0));
  assert.ok(atTop * aspect > graph.halfWidth && atTop * aspect < 26);
  const right = getVideoGraphHalfHeight(graph, aspect, Math.PI / 2, Math.PI / 2);
  const left = getVideoGraphHalfHeight(graph, aspect, Math.PI / 2, -Math.PI / 2);
  assert.equal(left, right);
  assert.ok(right > graph.axisHalfHeight && right < 23);
  assert.ok(getVideoGraphHalfHeight(graph, aspect, Math.PI / 2, 0) > right, 'front view needs more width');
});

test('enlarging the video scene cannot crop the height of a tall stack in a side view', () => {
  for (const aspect of [16 / 9, 9 / 16]) {
    const sideFit = 68;
    const frame = getVideoOrbitFrame(22, 64, aspect, null, 1.28, 24.5, sideFit);
    assert.equal(frame.visibleHalfHeight, sideFit);
    assert.ok(frame.visibleHalfHeight * aspect >= 24.5);
    const perspective = getVideoOrbitFrame(22, 64, aspect, 45, 1.28, 24.5, sideFit);
    assert.ok((perspective.distance - 22) * Math.tan(Math.PI / 8) >= sideFit);
  }
});

test('video bitrate scales above Full HD and has a lower bound for small exports', () => {
  assert.equal(getVideoBitrate(1920, 1080), 12000000);
  assert.equal(getVideoBitrate(3840, 2160), 48000000);
  assert.equal(getVideoBitrate(640, 360), 12000000);
});

test('video duration follows monthly observations, speed, and camera turn', () => {
  assert.equal(VIDEO_EXPORT_FPS, 30);
  const normal = getVideoFramePlan(1501, 1, [move(3)]);
  const faster = getVideoFramePlan(1501, 3, [move(3)]);
  assert.equal(normal.drawSteps, 1500);
  assert.equal(faster.drawSteps, 500);
  assert.equal(normal.totalFrames - faster.totalFrames, 1000);
  assert.equal(getVideoFramePlan(1501, 1, []).totalFrames + 90, normal.totalFrames);
  assert.throws(() => getVideoFramePlan(1, 1, []), /No monthly data/);
  assert.throws(() => getVideoFramePlan(1501, 0, []), /months per frame/);
});

test('each drawing frame ends on a real month and the last partial step reaches the final month', () => {
  const plan = getVideoFramePlan(7, 2, [move(1)]);
  const observations = Array.from({ length: plan.totalFrames }, (_, frame) => getVideoFrameTiming(frame, plan).observationIndex);
  assert.deepEqual(observations.slice(0, plan.startHoldFrames + plan.drawSteps),
    [...Array(plan.startHoldFrames).fill(0), 2, 4, 6]);
  assert.ok(observations.slice(plan.startHoldFrames + plan.drawSteps).every(index => index === 6));
  assert.equal(getVideoFrameTiming(plan.startHoldFrames + plan.drawSteps, plan).turn, 0);
  assert.equal(getVideoFrameTiming(plan.startHoldFrames + plan.drawSteps, plan).transition, 0);
  assert.equal(getVideoFrameTiming(plan.totalFrames - plan.endHoldFrames - 1, plan).turn, 1);
  assert.equal(getVideoFrameTiming(plan.totalFrames - 1, plan).turn, 1);
  assert.equal(getVideoFrameTiming(plan.totalFrames - 1, plan).transition, 1);

  const partial = getVideoFramePlan(8, 3, []);
  assert.equal(getVideoFrameTiming(partial.startHoldFrames + partial.drawSteps - 1, partial).observationIndex, 7);
  assert.equal(getVideoFrameTiming(partial.totalFrames - 1, partial).turn, 0);
});

test('camera path advances through moves at fixed frame boundaries', () => {
  const plan = getVideoFramePlan(13, 1, [move(1), move(1), move(1)]);
  assert.deepEqual(plan.stepFrames, Array(3).fill(VIDEO_EXPORT_FPS));
  assert.equal(plan.turnFrames, 3 * VIDEO_EXPORT_FPS);
  const first = plan.startHoldFrames + plan.drawSteps;
  for (let move = 0; move < 3; move++) {
    const start = getVideoFrameTiming(first + move * VIDEO_EXPORT_FPS, plan);
    const end = getVideoFrameTiming(first + (move + 1) * VIDEO_EXPORT_FPS - 1, plan);
    assert.equal(start.moveIndex, move);
    assert.equal(start.turn, 0);
    assert.equal(end.moveIndex, move);
    assert.equal(end.turn, 1);
    assert.equal(start.observationIndex, 12);
  }
  const hold = getVideoFrameTiming(plan.totalFrames - 1, plan);
  assert.equal(hold.moveIndex, 2);
  assert.equal(hold.turn, 1);

  const still = getVideoFramePlan(13, 1, []);
  assert.equal(still.turnFrames, 0);
  assert.equal(getVideoFrameTiming(still.totalFrames - 1, still).turn, 0);
  assert.equal(getVideoFramePlan(13, 1, Array(8).fill(move(1))).stepFrames.length, 8);
});

test('pause steps hold the last camera view for their exact duration', () => {
  const plan = getVideoFramePlan(13, 1, [
    move(2), { type: 'pause', seconds: 3 }, move(1),
  ]);
  assert.deepEqual(plan.stepFrames, [60, 90, 30]);
  assert.equal(plan.turnFrames, 180);
  const start = plan.startHoldFrames + plan.drawSteps;
  assert.equal(getVideoFrameTiming(start + 59, plan).moveIndex, 0);
  assert.equal(getVideoFrameTiming(start + 60, plan).moveIndex, 1);
  assert.equal(getVideoFrameTiming(start + 149, plan).moveIndex, 1);
  assert.equal(getVideoFrameTiming(start + 150, plan).moveIndex, 2);
  assert.equal(getVideoFrameTiming(start + 179, plan).turn, 1);
});

test('frame plans require a bounded list of valid timed steps', () => {
  for (const steps of [undefined, 3, Array(MAX_VIDEO_PATH_STEPS + 1).fill(move(1)),
    [move(NaN)], [move(-1)], [move(11)], [{ type: 'pause', seconds: 31 }], [{ type: 'unknown', seconds: 1 }]]) {
    assert.throws(() => getVideoFramePlan(13, 1, steps), /valid camera steps/);
  }
});
