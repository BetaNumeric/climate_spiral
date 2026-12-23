import { unrollFrame, unrollPolar } from './spiral-layout.mjs';

const PRESETS = {
  '1080p': [1920, 1080],
  portrait: [1080, 1920],
  square: [1080, 1080],
};

export const VIDEO_EXPORT_FPS = 30;
export const MAX_VIDEO_PATH_STEPS = 20;
export const DEFAULT_VIDEO_MOVE_SECONDS = 2;
export const DEFAULT_VIDEO_PAUSE_SECONDS = 1;
export const DEFAULT_VIDEO_CAMERA_PATH = {
  start: 'spiral-top',
  steps: [
    { type: 'pause', seconds: DEFAULT_VIDEO_PAUSE_SECONDS },
    { type: 'view', view: 'spiral-front' },
    { type: 'pause', seconds: DEFAULT_VIDEO_PAUSE_SECONDS },
  ],
};

export function getVideoDatasetTitle(datasetTitle, localSnapshot) {
  if (!localSnapshot) return datasetTitle;
  const place = localSnapshot.country?.name ?? localSnapshot.location.name;
  const scope = localSnapshot.scope ? ` (${localSnapshot.scope})` : '';
  return `${place.replaceAll('_', ' ')} Temperature${scope}`;
}

function videoLegend(rect, barPosition) {
  return { ...rect, barY: rect.y + Math.round(rect.height * barPosition) };
}

export function getVideoLayout(width, height, includeLegend = false, includeTitle = false) {
  const shortEdge = Math.min(width, height);
  const padding = Math.max(12, Math.round(shortEdge * 0.035));
  const top = includeTitle ? Math.round(shortEdge * 0.09) : 0;
  const title = includeTitle ? { x: padding, y: 0, width: width - 2 * padding, height: top } : null;
  const contentHeight = height - top;
  if (!includeLegend) return { title, scene: { x: 0, y: top, width, height: contentHeight }, legend: null, placement: 'none' };

  if (width > height) {
    return {
      title,
      scene: {
        x: Math.round(width * 0.03),
        y: top,
        width: Math.round(width * 0.55),
        height: contentHeight,
      },
      legend: videoLegend({
        x: Math.round(width * 0.59),
        y: top + Math.round(contentHeight * 0.34),
        width: Math.round(width * 0.29),
        height: Math.round(contentHeight * 0.32),
      }, 0.47),
      placement: 'side',
    };
  }

  const portrait = height > width;
  const legendHeight = Math.round(portrait ? shortEdge * 0.19 : contentHeight * 0.15);
  const legendY = portrait ? height - padding - legendHeight : top + Math.round(contentHeight * 0.76);
  const legend = videoLegend({
    x: padding,
    y: legendY,
    width: width - 2 * padding,
    height: Math.min(legendHeight, height - legendY - padding),
  }, portrait ? 0.40 : 0.47);
  const sceneHeight = portrait ? legend.barY - top : Math.round(contentHeight * 0.74);
  return {
    title,
    scene: { x: 0, y: top, width, height: sceneHeight },
    legend,
    placement: portrait ? 'overlay' : 'below',
  };
}

export function getVideoDimensions(preset, width, height, sourceWidth, sourceHeight) {
  if (preset === 'window') {
    const scale = Math.min(1, 1920 / Math.max(sourceWidth, sourceHeight));
    return [sourceWidth, sourceHeight].map(value => Math.max(2, Math.floor(value * scale / 2) * 2));
  }
  if (Object.hasOwn(PRESETS, preset)) return [...PRESETS[preset]];
  if (preset !== 'custom') throw new Error('Choose a video resolution.');
  if (![width, height].every(value => Number.isInteger(value) && value >= 128 && value <= 3840 && value % 2 === 0)) {
    throw new Error('Width and height must be even numbers between 128 and 3840 pixels.');
  }
  return [width, height];
}

export function getVideoOrbitFrame(radius, halfHeight, aspect, verticalFov = null,
  sceneScale = 1, horizontalHalfWidth = radius, minimumHalfHeight = 0) {
  if (!Number.isFinite(sceneScale) || sceneScale <= 0) throw new Error('Scene scale must be greater than zero.');
  const envelopeRadius = Math.hypot(radius, halfHeight);
  const scaledRadius = Math.max(envelopeRadius * 1.04 / sceneScale, minimumHalfHeight);
  // Orthographic tilt projects some height vertically, but never into the screen width.
  const visibleHalfHeight = verticalFov === null
    ? Math.max(scaledRadius, horizontalHalfWidth / aspect)
    : scaledRadius / Math.min(1, aspect);
  const halfFov = verticalFov === null ? null : verticalFov * Math.PI / 360;
  const distance = halfFov === null
    ? 2 * envelopeRadius + 10
    : Math.max(scaledRadius / Math.sin(Math.atan(Math.tan(halfFov) * Math.min(1, aspect))),
      minimumHalfHeight > 0 ? radius + minimumHalfHeight / Math.tan(halfFov) : 0);
  return { visibleHalfHeight, distance, far: distance + 2 * envelopeRadius };
}

export function getVideoGraphHalfHeight({ halfWidth, halfDepth, halfHeight, axisHalfHeight }, aspect, polar, azimuth) {
  const acrossMonths = Math.abs(Math.cos(azimuth));
  const acrossValues = Math.abs(Math.sin(azimuth));
  const top = Math.abs(Math.cos(polar));
  const side = Math.abs(Math.sin(polar));
  let horizontal = halfWidth * acrossMonths + halfDepth * acrossValues;
  let vertical = (halfWidth * acrossValues + halfDepth * acrossMonths) * top + halfHeight * side;
  if (axisHalfHeight !== null) {
    // Flat labels extend the footprint; year ticks sit beside it and fade out from above.
    const flatLabelX = 4.5, flatLabelZ = 5.25;
    const yearLabelWeight = Math.min(1, polar / (Math.PI / 12));
    horizontal += Math.max(top * (flatLabelX * acrossMonths + flatLabelZ * acrossValues), 5.9 * yearLabelWeight);
    vertical += top * (flatLabelX * acrossValues + flatLabelZ * acrossMonths) + (axisHalfHeight - halfHeight) * side;
  }
  const widthFit = horizontal / aspect;
  // Smooth the handoff between width-limited and height-limited framing during a turn.
  const fit = (widthFit + vertical + Math.hypot(widthFit - vertical, Math.max(widthFit, vertical) * 0.04)) / 2;
  return fit * 1.035;
}

export function getVideoOverheadFraming(views, aspect, layout, margin, minimumHalfHeight) {
  const overhead = view => Math.abs(view.polar) < 1e-5 && Math.abs(view.azimuth) < 1e-5;
  const heights = views.map(() => null);
  let lockedHeight = minimumHalfHeight;
  function measureFold() {
    const point = {};
    for (let step = 0; step <= 64; step++) {
      const mix = step / 64;
      const frame = unrollFrame(mix, layout);
      for (const radius of [layout.minRadius, layout.maxRadius]) {
        for (let sample = 0; sample <= 64; sample++) {
          unrollPolar(radius, sample / 64, mix, layout, point);
          lockedHeight = Math.max(lockedHeight, (Math.abs(point.x + frame.x) + margin) / aspect,
            Math.abs(point.z + frame.z) + margin);
        }
      }
    }
  }
  let measured = false;
  for (let start = 0; start < views.length;) {
    if (!overhead(views[start])) { start++; continue; }
    let end = start + 1;
    while (end < views.length && overhead(views[end])) end++;
    // Include overhead holds so a fold never jumps to a new scale on its first or last frame.
    if (views.slice(start + 1, end).some(view => view.layout !== views[start].layout)) {
      if (!measured) { measureFold(); measured = true; }
      heights.fill(lockedHeight, start, end);
    }
    start = end;
  }
  return heights;
}

export function getVideoBitrate(width, height) {
  return Math.round(12000000 * Math.max(1, width * height / (1920 * 1080)));
}

export function getVideoFramePlan(observationCount, observationsPerFrame, steps, cadence = 'monthly') {
  const daily = cadence === 'daily';
  const max = daily ? 120 : 12;
  if (!Number.isInteger(observationCount) || observationCount < 2) throw new Error(`No ${cadence} data is available to export.`);
  if (!Number.isInteger(observationsPerFrame) || observationsPerFrame < 1 || observationsPerFrame > max) {
    throw new Error(`Choose between 1 and ${max} ${daily ? 'days' : 'months'} per frame.`);
  }
  if (!Array.isArray(steps) || steps.length > MAX_VIDEO_PATH_STEPS || steps.some(step =>
    !['view', 'pause'].includes(step?.type) || !Number.isFinite(step.seconds)
    || step.seconds < 0 || step.seconds > (step.type === 'pause' ? 30 : 10))) {
    throw new Error(`Choose up to ${MAX_VIDEO_PATH_STEPS} valid camera steps.`);
  }
  const startHoldFrames = Math.round(0.25 * VIDEO_EXPORT_FPS);
  const drawSteps = Math.ceil((observationCount - 1) / observationsPerFrame);
  const stepFrames = steps.map(step => Math.round(step.seconds * VIDEO_EXPORT_FPS));
  const turnFrames = stepFrames.reduce((total, frames) => total + frames, 0);
  const endHoldFrames = Math.round(0.5 * VIDEO_EXPORT_FPS);
  return {
    observationCount, observationsPerFrame, startHoldFrames, drawSteps, stepFrames, turnFrames, endHoldFrames,
    totalFrames: startHoldFrames + drawSteps + turnFrames + endHoldFrames,
  };
}

export function getVideoFrameTiming(frameIndex, plan) {
  const drawStep = Math.max(0, frameIndex - plan.startHoldFrames + 1);
  const observationIndex = Math.min(plan.observationCount - 1, drawStep * plan.observationsPerFrame);
  const turnStep = frameIndex - plan.startHoldFrames - plan.drawSteps;
  let moveIndex = 0;
  let stepStart = 0;
  while (moveIndex < plan.stepFrames.length - 1 && turnStep >= stepStart + plan.stepFrames[moveIndex]) {
    stepStart += plan.stepFrames[moveIndex++];
  }
  const frames = plan.stepFrames[moveIndex] || 0;
  const moveStep = turnStep - stepStart;
  const fraction = frames > 1 ? Math.max(0, Math.min(1, moveStep / (frames - 1)))
    : moveStep >= 0 && frames === 1 ? 1 : 0;
  return { observationIndex, moveIndex, transition: fraction,
    turn: fraction * fraction * (3 - 2 * fraction) };
}
