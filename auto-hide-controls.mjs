export function setupAutoHideControls({ toggle, title, footer, timeline, panels, menu, setTimelineVisible }) {
    const preference = 'climate-spiral:auto-hide-controls';
    const controls = [title, timeline, ...footer.querySelectorAll('#transportGroup, #buttonGroup')];
    const controlFor = target => controls.find(control => control.contains(target));
    const pressed = new Map();
    let hovered;
    let touchRevealed = false;
    let touchTimer;

    try { toggle.checked = localStorage.getItem(preference) === 'true'; }
    catch { /* The preference can still be changed for this page. */ }

    function refresh() {
        if (!toggle.checked) return;
        const active = document.activeElement;
        const keyboardFocus = active?.matches(':focus-visible') ? controlFor(active) : undefined;
        const held = new Set(pressed.values());
        for (const control of controls) {
            const visible = touchRevealed || hovered === control || keyboardFocus === control || held.has(control)
                || (control === title && !menu.hidden)
                || (control.id === 'buttonGroup' && panels.some(panel => panel.classList.contains('visible')));
            if (control === timeline) setTimelineVisible(Boolean(visible));
            else control.classList.toggle('control-hidden', !visible);
        }
    }

    function applyMode() {
        footer.classList.toggle('auto-hide-active', toggle.checked);
        if (toggle.checked) refresh();
        else {
            for (const control of controls) control.classList.remove('control-hidden');
            setTimelineVisible(false);
        }
    }

    toggle.addEventListener('change', () => {
        try { localStorage.setItem(preference, String(toggle.checked)); }
        catch { /* Storage is optional. */ }
        hovered = undefined;
        touchRevealed = false;
        clearTimeout(touchTimer);
        applyMode();
    });
    applyMode();

    document.addEventListener('pointermove', ({ clientX: x, clientY: y, pointerType, buttons }) => {
        if (!toggle.checked || pointerType !== 'mouse' || buttons) return;
        let nearest;
        let distance = Infinity;
        const footerBox = footer.getBoundingClientRect();
        for (const control of controls) {
            const box = (control === title ? title.firstElementChild : control).getBoundingClientRect();
            if (!box.width || !box.height) continue;
            // Use the resting timeline position even while its collapsed transform is applied.
            const top = control === timeline ? footerBox.top + timeline.offsetTop : box.top;
            const dx = Math.max(box.left - x, x - box.right, 0);
            const dy = Math.max(top - y, y - top - box.height, 0);
            const score = Math.hypot(dx, dy);
            if (dx <= 8 && dy <= 24 && score < distance) {
                nearest = control;
                distance = score;
            }
        }
        if (nearest === hovered && !touchRevealed) return;
        hovered = nearest;
        touchRevealed = false;
        clearTimeout(touchTimer);
        refresh();
    }, { passive: true });

    const leave = () => { hovered = undefined; pressed.clear(); refresh(); };
    document.addEventListener('pointerout', event => {
        if (event.pointerType === 'mouse' && !event.relatedTarget) leave();
    });
    window.addEventListener('blur', leave);

    document.addEventListener('focusin', refresh);
    document.addEventListener('focusout', () => queueMicrotask(refresh));
    document.addEventListener('pointerdown', event => {
        if (!toggle.checked) return;
        if (event.pointerType !== 'mouse') hovered = undefined;
        const control = controlFor(event.target);
        if (control) pressed.set(event.pointerId, control);
        refresh();
    }, true);
    const release = event => {
        if (!pressed.delete(event.pointerId)) return;
        if (event.pointerType !== 'mouse') revealOnTouch();
        else refresh();
    };
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);

    const observer = new MutationObserver(refresh);
    panels.forEach(panel => observer.observe(panel, { attributeFilter: ['class'] }));
    observer.observe(menu, { attributeFilter: ['hidden'] });

    function revealOnTouch() {
        if (!toggle.checked) return;
        touchRevealed = true;
        clearTimeout(touchTimer);
        touchTimer = setTimeout(() => { touchRevealed = false; refresh(); }, 3500);
        refresh();
    }
    return revealOnTouch;
}
