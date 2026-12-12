const HOLD_DELAY_MS = 450;
const HOLD_REPEAT_MS = 120;

function precedingIndex(stops, value, key) {
    let low = 0, high = stops.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (key(stops[mid]) <= value) low = mid + 1;
        else high = mid;
    }
    return Math.max(0, low - 1);
}

function timelineInterval(position, stops) {
    const index = precedingIndex(stops, position, stop => stop);
    const start = stops[index], end = stops[index + 1];
    const fraction = end === undefined ? 0 : Math.max(0, (position - start) / (end - start));
    return { index, fraction };
}

export function captureTimelinePosition(position, stops, dateAt) {
    const { index, fraction } = timelineInterval(position, stops);
    return { date: dateAt(stops[index]), fraction };
}

export function restoreTimelinePosition({ date, fraction = 0 }, stops, dateAt) {
    if (!stops.length) return 0;
    const index = precedingIndex(stops, date, dateAt);
    const start = stops[index], end = stops[index + 1];
    if (end === undefined) return start;
    const startDate = dateAt(start);
    if (startDate === date) return start + fraction * (end - start);
    // A data revision or disabling interpolation can remove the selected month.
    return date - startDate <= dateAt(end) - date ? start : end;
}

export function remapTimelinePosition(position, previousStops, nextStops) {
    if (!previousStops.length || !nextStops.length) return 0;
    const { index, fraction } = timelineInterval(position, previousStops);
    if (index >= nextStops.length - 1) return nextStops.at(-1);
    return nextStops[index] + fraction * (nextStops[index + 1] - nextStops[index]);
}

export function getCalendarStepIndex(stops, currentMonth, direction, months = 12) {
    if (!stops.length) return 0;
    const target = currentMonth + direction * months;
    if (direction > 0) {
        for (const stop of stops) if (stop.month >= target) return stop.index;
        return stops[stops.length - 1].index;
    }
    for (let i = stops.length - 1; i >= 0; i--) if (stops[i].month <= target) return stops[i].index;
    return stops[0].index;
}

export function setupStepButtons({ buttons, step, isBusy, document: ownerDocument = document, window: ownerWindow = window }) {
    let active = null;
    let timer = null;
    let suppressedClick = null;
    const listeners = [];
    const listen = (target, type, handler) => {
        target.addEventListener(type, handler);
        listeners.push([target, type, handler]);
    };
    const stop = () => {
        clearTimeout(timer);
        timer = null;
        active = null;
    };
    const repeat = () => {
        if (!active) return;
        const { button, direction, shift } = active;
        if (ownerDocument.hidden || isBusy() || button.disabled || !button.isConnected
            || !button.getClientRects().length || !step(direction, shift ? 12 : 1)) {
            stop();
            return;
        }
        timer = setTimeout(repeat, HOLD_REPEAT_MS);
    };
    for (const { button, direction } of buttons) {
        listen(button, 'pointerdown', event => {
            if (event.button !== 0 || event.isPrimary === false || button.disabled || isBusy()) return;
            stop();
            suppressedClick = button;
            active = { button, direction, pointerId: event.pointerId, shift: event.shiftKey };
            // Step immediately, then repeat only after a deliberate hold.
            if (!step(direction, event.shiftKey ? 12 : 1)) { stop(); return; }
            if (button.setPointerCapture) button.setPointerCapture(event.pointerId);
            timer = setTimeout(repeat, HOLD_DELAY_MS);
        });
        listen(button, 'click', event => {
            if (suppressedClick === button && (event.detail > 0 || event.pointerType)) {
                suppressedClick = null;
                event.preventDefault();
                return;
            }
            if (!button.disabled && !isBusy()) step(direction, event.shiftKey ? 12 : 1);
        });
        listen(button, 'pointermove', event => {
            if (active?.button !== button || active.pointerId !== event.pointerId) return;
            const bounds = button.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right
                || event.clientY < bounds.top || event.clientY > bounds.bottom) stop();
            else active.shift = event.shiftKey;
        });
        listen(button, 'pointerleave', () => { if (active?.button === button) stop(); });
        listen(button, 'lostpointercapture', () => { if (active?.button === button) stop(); });
    }
    const endPointer = event => { if (active?.pointerId === event.pointerId) stop(); };
    listen(ownerDocument, 'pointerup', endPointer);
    listen(ownerDocument, 'pointercancel', endPointer);
    listen(ownerDocument, 'pointerdown', event => {
        if (active && active.pointerId !== event.pointerId) stop();
    });
    listen(ownerDocument, 'visibilitychange', () => { if (ownerDocument.hidden) stop(); });
    listen(ownerWindow, 'blur', stop);
    listen(ownerDocument, 'keydown', event => {
        if (event.key === 'Shift' && active) active.shift = true;
        else stop();
    });
    listen(ownerDocument, 'keyup', event => { if (event.key === 'Shift' && active) active.shift = false; });
    return () => {
        stop();
        listeners.forEach(([target, type, handler]) => target.removeEventListener(type, handler));
    };
}
