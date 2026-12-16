import React, { useCallback, useId, useState } from 'react';
import styled from 'styled-components';

import { ActionIcon } from '../Editor/ActionIcon';
import { ActionTooltip } from '../Editor/ActionTooltip';
import { EditorDialog } from '../Editor/EditorErrorDialog';
import type { AttributeControls } from '../Editor/Editor.types';

import { LinkControls } from './VisualEditor.styled';

const Search = styled.div`
    flex: 1;
    min-width: 0;

    > input {
        width: 100%;
    }
`;

const Options = styled.div`
    width: 100%;
    height: min(55vh, 420px);
    overflow: auto;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-content: start;
    gap: 8px;

    @media (max-width: 480px) {
        grid-template-columns: 1fr;
    }

    > button {
        text-align: left;
        min-height: 72px;
        padding: 12px;
        border: 1px solid var(--mdx-border, #dcdce4);
        border-radius: 4px;
        white-space: normal;
    }

    > button[aria-selected='true'] {
        background: var(--mdx-active);
        border-color: var(--mdx-accent);
    }
`;

function ComponentOptions({
    names,
    labels,
    descriptions,
    onSelect,
    onClose,
    searchControl,
}: {
    searchControl?: AttributeControls['componentSearch'];
    names: string[];
    labels: Record<string, string>;
    descriptions: Record<string, string>;
    onSelect(name: string): void | boolean;
    onClose(): void;
}) {
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    const [usage, setUsage] = useState<Record<string, number>>(() => {
        try {
            const value = JSON.parse(window.localStorage.getItem('mdx-component-usage') || '{}');

            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch {
            return {};
        }
    });
    const focusSearch = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
    const listId = useId();
    const prefix = query.trim().replace(/^</, '').toLowerCase();
    const count = (name: string) => (Number.isSafeInteger(usage[name]) && usage[name] >= 0 ? usage[name] : 0);
    const matches = names
        .filter(
            (name) =>
                name.toLowerCase().includes(prefix) ||
                labels[name]?.toLowerCase().includes(prefix) ||
                descriptions[name]?.toLowerCase().includes(prefix),
        )
        .sort((a, b) => count(b) - count(a) || a.localeCompare(b));
    const selectName = (name: string) => {
        if (onSelect(name) === false) return;

        const next = { ...usage, [name]: count(name) + 1 };
        setUsage(next);
        try {
            window.localStorage.setItem('mdx-component-usage', JSON.stringify(next));
        } catch {
            // The picker also works when browser storage is disabled.
        }
    };
    const searchProps: React.ComponentPropsWithRef<'input'> = {
        ref: focusSearch,
        role: 'combobox',
        'aria-label': 'Название компонента',
        'aria-autocomplete': 'list',
        'aria-controls': listId,
        'aria-expanded': true,
        'aria-activedescendant': matches[active] ? `${listId}-${active}` : undefined,
        placeholder: 'Найти компонент',
        value: query,
        onChange: (event) => {
            setQuery(event.target.value);
            setActive(0);
        },
        onKeyDown: (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();

                if (matches[active]) selectName(matches[active]);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            } else if (matches.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                const index = active + (event.key === 'ArrowDown' ? 1 : -1);
                const next = (index + matches.length) % matches.length;
                setActive(next);
                document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: 'nearest' });
            }
        },
    };

    return (
        <LinkControls role="group" aria-label="Вставка компонента">
            <Search>{searchControl?.(searchProps) ?? <input {...searchProps} />}</Search>
            <ActionTooltip text="Закрыть список компонентов">
                <button type="button" aria-label="Закрыть список компонентов" onClick={onClose}>
                    <ActionIcon name="close" />
                </button>
            </ActionTooltip>
            <Options data-component-picker-results="" id={listId} role="listbox" aria-label="Компоненты MDX">
                {matches.length ? (
                    matches.map((name, index) => (
                        <button
                            type="button"
                            id={`${listId}-${index}`}
                            key={name}
                            role="option"
                            aria-selected={index === active}
                            tabIndex={-1}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => selectName(name)}
                        >
                            <span>{labels[name] ?? name}</span>
                            {descriptions[name] && (
                                <span style={{ display: 'block', whiteSpace: 'normal' }}>{descriptions[name]}</span>
                            )}
                        </button>
                    ))
                ) : (
                    <span role="status">Компоненты не найдены</span>
                )}
            </Options>
        </LinkControls>
    );
}

type PickerProps = React.ComponentProps<typeof ComponentOptions> & { controls?: AttributeControls };

export function ComponentPicker({ controls, ...props }: PickerProps) {
    const title = 'Вставить компонент';
    const content = controls?.componentPicker?.({
        options: props.names.map((name) => ({
            value: name,
            label: props.labels[name] ?? name,
            description: props.descriptions[name],
        })),
        onChange: props.onSelect,
    }) ?? <ComponentOptions {...props} searchControl={controls?.componentSearch} />;

    return (
        controls?.dialog?.({
            title,
            closeLabel: 'Закрыть вставку компонента',
            children: content,
            onClose: props.onClose,
        }) ?? (
            <EditorDialog title={title} onClose={props.onClose}>
                {content}
            </EditorDialog>
        )
    );
}
