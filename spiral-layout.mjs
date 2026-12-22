export function calendarYear(decimalYear) {
  return Math.floor(decimalYear + 1e-7);
}

export function calendarMonth(decimalYear) {
  return Math.floor(decimalYear * 12 + 1e-6);
}

export function areAdjacentMonths(a, b) {
  return calendarMonth(b) - calendarMonth(a) <= 1;
}

export function matchedYearSpacing(years, lineWidth, targetHeight, maxSpacing) {
  const targetSpacing = targetHeight / years;
  const clearance = Math.min(lineWidth * 0.05, Math.max(0, lineWidth - targetSpacing));
  return Math.max(lineWidth + clearance, Math.min(targetSpacing, maxSpacing));
}

export function yearLabelInterval(spacing) {
  if (spacing <= 0) return Infinity;
  // Keep the 1.5-world-unit glyphs apart with familiar 10, 20, 50, ... year intervals.
  const decades = Math.max(1, 1.5 / (spacing * 10));
  const magnitude = 10 ** Math.floor(Math.log10(decades));
  return 10 * magnitude * [1, 2, 5, 10].find(step => step * magnitude >= decades);
}

export function fitTopHalfHeight(baseHalfHeight, topRadius, aspect, polar, layout) {
  const topHalfHeight = topRadius / Math.min(1, aspect);
  // Blend endpoint sizes by tilt, not by the changing diagonal silhouette.
  const t = Math.max(0, Math.min(1, polar / (Math.PI / 2)));
  const topWeight = (1 - t * t * (3 - 2 * t)) * (1 - layout);
  return baseHalfHeight + (topHalfHeight - baseHalfHeight) * topWeight;
}

export function isConnectedDataSegment(a, b, splitYears = false) {
  return !a.missing && !b.missing && areAdjacentMonths(a.decimalYear, b.decimalYear)
    && (!splitYears || a.stripYear === b.stripYear);
}

export function layoutEase(progress) {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * t * (10 + t * (-15 + 6 * t));
}

export function monthLabelOpacity(clearance) {
  return layoutEase((clearance - 0.12) / 0.88);
}

export function graphYearLabelOffset(azimuth, layout) {
  const halfDepth = (layout.maxRadius - layout.minRadius) / 2;
  return Math.abs(Math.cos(azimuth)) * layout.width / 2
    + Math.abs(Math.sin(azimuth)) * halfDepth + 3.4;
}

export function yearColumnOffset(azimuth, progress, layout, frame, spiralOffset) {
  const end = graphYearLabelOffset(azimuth, layout);
  if (progress === 0) return spiralOffset;
  if (progress === 1) return end;

  // Follow the projected right edge, even when the opening arc bulges beyond both layouts.
  const x = Math.cos(azimuth), z = -Math.sin(azimuth);
  const point = {};
  const padding = spiralOffset - layout.maxRadius;
  let offset = spiralOffset + (end - spiralOffset) * progress;
  const blend = 4 * progress * (1 - progress);
  for (const radius of [layout.minRadius, layout.maxRadius]) {
    for (let step = 0; step <= 32; step++) {
      unrollPolar(radius, step / 32, progress, layout, point);
      const edge = (point.x + frame.x) * x + (point.z + frame.z) * z + padding;
      // Round the maximum so switching between the two ends doesn't jolt the column.
      const overlap = Math.max(0, blend - Math.abs(edge - offset));
      offset = Math.max(edge, offset) + overlap * overlap / (4 * blend);
    }
  }
  return offset;
}

const GUIDE_EDGE_BLEND = 0.2;

export function verticalGuideOpacity(side, azimuth, progress) {
  // The mirrored scale would reverse its tick order when this projected spacing reaches zero.
  const direction = side * Math.sin(azimuth);
  const spacing = 1 - progress * (1 - direction);
  const keep = layoutEase(direction / GUIDE_EDGE_BLEND);
  return keep + (1 - keep) * layoutEase(spacing);
}

export function verticalGuidePosition(radius, side, azimuth, progress, layout, target = {}) {
  const x = side * radius * Math.cos(azimuth);
  const z = -side * radius * Math.sin(azimuth);
  // Change edges only around the front/back, where the value guides fade out.
  const farSide = 2 * layoutEase((Math.sin(azimuth) / GUIDE_EDGE_BLEND + 1) / 2) - 1;
  target.x = x + (-farSide * layout.width / 2 - x) * progress;
  target.z = z + (layout.center - radius - z) * progress;
  return target;
}

export function monthlyGraphSamples(dates, samplesPerMonth) {
  const strips = yearlySegments(dates).map(({ start, end }) => {
    const year = calendarYear(dates[start]);
    const closesYear = end + 1 < dates.length && Math.abs(dates[end + 1] - year - 1) < 1e-7
      && areAdjacentMonths(dates[end], dates[end + 1]);
    return { start, lastOwned: end, end: end + Number(closesYear), year };
  });
  const samples = [], observationIndices = [];
  let stripIndex = 0;
  for (let index = 0; index <= (dates.length - 1) * samplesPerMonth; index++) {
    const sample = index / samplesPerMonth;
    const a = Math.floor(sample), b = Math.min(a + 1, dates.length - 1);
    while (stripIndex < strips.length - 1 && a > strips[stripIndex].lastOwned) stripIndex++;
    const strip = strips[stripIndex];
    const previous = strips[stripIndex - 1];
    // The same observed January closes one strip and starts the next. No month is discarded or predicted.
    if (sample === a && previous?.end === a && previous.year !== strip.year) {
      samples.push({ sourceIndex: index, strip: stripIndex - 1, year: previous.year, phase: 1, t: 1, missing: false });
    }
    if (sample === a) observationIndices.push(samples.length);
    const date = dates[a] + (dates[b] - dates[a]) * (sample - a);
    samples.push({ sourceIndex: index, strip: stripIndex, year: strip.year, phase: date - strip.year,
      t: (sample - strip.start) / (strip.end - strip.start || 1), missing: sample > strip.end });
  }
  return { strips, samples, observationIndices };
}

export function yearlySegments(dates) {
  if (!dates.length) return [];
  const segments = [];
  let start = 0;
  for (let index = 1; index <= dates.length; index++) {
    if (index === dates.length || calendarYear(dates[index]) !== calendarYear(dates[index - 1])
        || !areAdjacentMonths(dates[index - 1], dates[index])) {
      segments.push({ start, end: index - 1 });
      start = index;
    }
  }
  return segments;
}

export function graphLayout(minRadius, maxRadius) {
  const width = Math.max(32, maxRadius * 2);
  const center = (minRadius + maxRadius) / 2;
  return {
    width, center, minRadius, maxRadius,
    monthZ: center - minRadius + 3,
    yearZ: center - maxRadius - 4,
    radius: Math.hypot(width / 2 + 6, (maxRadius - minRadius) / 2 + 7),
  };
}

// Reduce the curvature to zero while retaining the value as a normal offset.
export function unrollPolar(radius, phase, progress, layout, target = {}) {
  const bend = 1 - progress;
  const reference = layout.width / (2 * Math.PI);
  const angle = 2 * Math.PI * phase * bend;
  if (bend < 1e-6) {
    target.x = layout.width * (phase - 0.5);
    target.z = layout.center - radius;
  } else {
    target.x = (reference / bend + radius - reference) * Math.sin(angle) - progress * layout.width / 2;
    target.z = reference / bend * 2 * Math.sin(angle / 2) ** 2
      - (radius - reference) * Math.cos(angle) - reference + progress * layout.center;
  }
  return target;
}

export function unrollFrame(progress, layout) {
  let x = 0, z = 0;
  const point = {};
  // A fixed arc centroid moves smoothly; a changing bounding-box extremum can introduce jolts.
  for (let step = 0; step < 64; step++) {
    unrollPolar(layout.center, (step + 0.5) / 64, progress, layout, point);
    x -= point.x / 64;
    z -= point.z / 64;
  }
  return {
    x, z,
    radius: (1 - progress) * (layout.maxRadius + 7) + progress * layout.radius
      + Math.sin(Math.PI * progress) ** 2 * layout.width * 0.08,
  };
}

export function referenceGuideGap(radius, labelWidth, azimuth, bend, layout) {
  const turn = 2 * Math.PI;
  const wrapped = 0.375 - azimuth / turn;
  const phaseOnRing = wrapped - Math.floor(wrapped);
  const length = Math.max(1e-6, turn * radius * (1 - bend) + layout.width * bend);
  const width = labelWidth * (1 + 0.25 * bend);
  const release = layoutEase((bend - 0.55) / 0.45);
  const wrap = 1 - layoutEase(bend * 8);
  // Fade near the opening so rotating across it never jumps a visible label between the ends.
  const seamDistance = Math.min(phaseOnRing, 1 - phaseOnRing) * length;
  const visibility = 1 - (1 - wrap) * (1 - release) * (1 - layoutEase(seamDistance / (width / 2)));
  const overhang = Math.max(2.6, width / 2 + 0.25);
  return {
    phase: phaseOnRing * (1 - bend) - release * overhang / length,
    halfWidth: Math.min(0.24, width / (2 * length)),
    wrap, visibility,
  };
}
