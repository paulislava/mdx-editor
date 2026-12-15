import React, { useCallback, useId, useState } from 'react';
import styled from 'styled-components';

import { ActionIcon } from '../Editor/ActionIcon';
import { ActionTooltip } from '../Editor/ActionTooltip';
import { EditorDialog } from '../Editor/EditorErrorDialog';
import type { AttributeControls } from '../Editor/Editor.types';

import { LinkControls } from './VisualEditor.styled';

const Options = styled.div`
    flex-basis: 100%;
    max-height: 12rem;
    overflow: auto;
    display: grid;
    gap: 2px;

    > button {
        text-align: left;
    }

    > button[aria-selected='true'] {
        background: var(--mdx-active);
        border-color: var(--mdx-accent);
    }
`;

function ComponentOptions({
    names,
    labels,
    onSelect,
    onClose,
}: {
    names: string[];
    labels: Record<string, string>;
    onSelect(name: string): void;
    onClose(): void;
}) {
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    const focusSearch = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
    const listId = useId();
    const prefix = query.trim().replace(/^</, '').toLowerCase();
    const matches = names.filter(
        (name) => name.toLowerCase().includes(prefix) || labels[name]?.toLowerCase().includes(prefix),
    );
    const select = () => {
        if (matches[active]) onSelect(matches[active]);
    };

    return (
        <LinkControls role="group" aria-label="Вставка компонента">
            <input
                ref={focusSearch}
                role="combobox"
                aria-label="Название компонента"
                aria-autocomplete="list"
                aria-controls={listId}
                aria-expanded={matches.length > 0}
                aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
                placeholder="Найти компонент"
                value={query}
                onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        select();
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
                }}
            />
            <ActionTooltip text="Закрыть список компонентов">
                <button type="button" aria-label="Закрыть список компонентов" onClick={onClose}>
                    <ActionIcon name="close" />
                </button>
            </ActionTooltip>
            {matches.length ? (
                <Options id={listId} role="listbox" aria-label="Компоненты MDX">
                    {matches.map((name, index) => (
                        <button
                            type="button"
                            id={`${listId}-${index}`}
                            key={name}
                            role="option"
                            aria-selected={index === active}
                            tabIndex={-1}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => onSelect(name)}
                        >
                            {labels[name] ?? name}
                        </button>
                    ))}
                </Options>
            ) : (
                <span role="status">Компоненты не найдены</span>
            )}
        </LinkControls>
    );
}

type PickerProps = React.ComponentProps<typeof ComponentOptions> & { controls?: AttributeControls };

export function ComponentPicker({ controls, ...props }: PickerProps) {
    const title = 'Вставить компонент';
    const content = controls?.componentPicker?.({
        options: props.names.map((name) => ({ value: name, label: props.labels[name] ?? name })),
        onChange: props.onSelect,
    }) ?? <ComponentOptions {...props} />;

    return (
        controls?.dialog?.({
            title,
            closeLabel: 'Закрыть вставку компонента',
            children: content,
            onClose: props.onClose,
        }) ?? (
            <EditorDialog title={title} onClose={props.onClose} compact>
                {content}
            </EditorDialog>
        )
    );
}
