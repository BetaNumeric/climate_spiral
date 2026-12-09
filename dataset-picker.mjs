export function setupDatasetPicker({ button, label, menu, datasets, isBusy, onOpen, onSelect }) {
    let selected;
    const options = Object.entries(datasets).map(([key, dataset]) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.value = key;
        option.tabIndex = -1;
        option.className = dataset.variantOf ? 'dataset-option dataset-variant' : 'dataset-option';
        option.setAttribute('role', 'menuitemradio');
        option.textContent = dataset.variantLabel ?? dataset.title;
        if (dataset.variantLabel) option.setAttribute('aria-label', dataset.title);
        option.addEventListener('click', () => {
            if (isBusy()) return;
            close(true);
            onSelect(key);
        });
        return option;
    });
    menu.replaceChildren(...options);

    function setSelection(key) {
        for (const option of options) {
            const checked = option.value === key;
            option.setAttribute('aria-checked', String(checked));
            if (checked) selected = option;
        }
        label.textContent = datasets[key].title;
    }

    function close(restoreFocus = false) {
        if (menu.hidden) return false;
        menu.hidden = true;
        button.setAttribute('aria-expanded', 'false');
        if (restoreFocus) button.focus({ preventScroll: true });
        return true;
    }

    function open() {
        if (isBusy()) return;
        onOpen();
        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        selected.focus();
    }

    button.addEventListener('click', () => { if (!close(true)) open(); });
    button.addEventListener('keydown', event => {
        if (event.key !== 'ArrowDown' || !menu.hidden || isBusy()) return;
        event.preventDefault();
        open();
    });
    menu.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape' || event.key === 'Tab') {
            close(true);
            if (event.key === 'Escape') event.preventDefault();
            return;
        }
        if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
        const index = options.indexOf(event.target);
        let next;
        if (event.key === 'Home') next = options[0];
        else if (event.key === 'End') next = options.at(-1);
        else if (event.key === 'ArrowDown') next = options[(index + 1) % options.length];
        else if (event.key === 'ArrowUp') next = options[(index + options.length - 1) % options.length];
        else if (event.key.length === 1 && event.key !== ' ') {
            const first = event.key.toLowerCase();
            next = [...options.slice(index + 1), ...options.slice(0, index + 1)]
                .find(option => option.textContent.toLowerCase().startsWith(first));
        }
        if (next) {
            event.preventDefault();
            next.focus();
        }
    });
    document.addEventListener('pointerdown', event => {
        const path = event.composedPath();
        if (!path.includes(button) && !path.includes(menu)) close();
    });
    return { close, setSelection };
}
