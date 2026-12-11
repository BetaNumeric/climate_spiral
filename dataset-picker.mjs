export function setupDatasetPicker({ button, label, menu, datasets, isBusy, onOpen, onSelect }) {
    let selectedKey;
    const options = new Map();
    const groups = new Map();
    const entries = document.createDocumentFragment();
    const groupKeyFor = key => datasets[key]?.variantOf ?? key;

    function setExpanded(group, expanded) {
        group.items.hidden = !expanded;
        group.toggle.setAttribute('aria-expanded', String(expanded));
    }

    function addGroup(key, title) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.value = key;
        toggle.tabIndex = -1;
        toggle.id = `${menu.id}-${key}-toggle`;
        toggle.className = 'dataset-option dataset-group-toggle';
        toggle.setAttribute('role', 'menuitem');
        const chevron = document.createElement('span');
        chevron.className = 'chevron';
        chevron.setAttribute('aria-hidden', 'true');
        toggle.append(title, chevron);

        const items = document.createElement('div');
        items.id = `${menu.id}-${key}-items`;
        items.setAttribute('role', 'group');
        items.setAttribute('aria-labelledby', toggle.id);
        toggle.setAttribute('aria-controls', items.id);
        const group = { toggle, items };
        setExpanded(group, false);
        toggle.addEventListener('click', () => {
            if (isBusy()) return;
            setExpanded(group, items.hidden);
            if (!items.hidden) items.scrollIntoView({ block: 'nearest' });
        });
        groups.set(key, group);
        entries.append(toggle, items);
        return group;
    }

    for (const [key, dataset] of Object.entries(datasets)) {
        const groupKey = groupKeyFor(key);
        const groupLabel = datasets[groupKey].groupLabel;
        const group = groupLabel ? (groups.get(groupKey) ?? addGroup(groupKey, groupLabel)) : null;
        const option = document.createElement('button');
        option.type = 'button';
        option.value = key;
        option.tabIndex = -1;
        option.className = group || dataset.variantOf ? 'dataset-option dataset-variant' : 'dataset-option';
        option.setAttribute('role', 'menuitemradio');
        option.textContent = dataset.variantLabel ?? dataset.title;
        if (dataset.variantLabel) option.setAttribute('aria-label', dataset.title);
        option.addEventListener('click', () => {
            if (isBusy()) return;
            close(true);
            onSelect(key);
        });
        options.set(key, option);
        (group?.items ?? entries).append(option);
    }
    menu.replaceChildren(entries);

    function setSelection(key) {
        for (const [optionKey, option] of options) {
            option.setAttribute('aria-checked', String(optionKey === key));
        }
        selectedKey = key;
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
        for (const [key, group] of groups) setExpanded(group, key === groupKeyFor(selectedKey));
        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        options.get(selectedKey).focus();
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
        const rows = [...menu.querySelectorAll('button')].filter(row => !row.closest('[hidden]'));
        const index = rows.indexOf(event.target);
        const group = groups.get(groupKeyFor(event.target.value));
        let next;
        if (event.key === 'Home') next = rows[0];
        else if (event.key === 'End') next = rows.at(-1);
        else if (event.key === 'ArrowDown') next = rows[(index + 1) % rows.length];
        else if (event.key === 'ArrowUp') next = rows[(index + rows.length - 1) % rows.length];
        else if (event.key === 'ArrowRight' && group?.toggle === event.target) {
            setExpanded(group, true);
            next = group.items.firstElementChild;
        } else if (event.key === 'ArrowLeft' && group && !group.items.hidden) {
            setExpanded(group, false);
            next = group.toggle;
        } else if (event.key.length === 1 && event.key !== ' ') {
            const first = event.key.toLowerCase();
            next = [...rows.slice(index + 1), ...rows.slice(0, index + 1)]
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
