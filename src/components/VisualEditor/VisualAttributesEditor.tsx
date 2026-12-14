import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { startCompletion } from '@codemirror/autocomplete';
import { linter } from '@codemirror/lint';
import styled from 'styled-components';

import { ActionIcon } from '../Editor/ActionIcon';
import { ActionTooltip } from '../Editor/ActionTooltip';
import { CodeMirror } from '../Editor/Editor.styled';

import type { AttributeDraft } from './attributeSource';
import {
    applyRawAttributeFields,
    readAttributeFields,
    setAttributeField,
    type AttributeDefinition,
    type AttributeField,
} from './attributeForm';
import { LinkControls } from './VisualEditor.styled';

const Draft = styled.div`
    flex: 0 0 100%;
    order: -1;
    max-height: min(60vh, 520px);
    overflow: auto;
    border: 1px solid var(--mdx-border);
    border-radius: 4px;
    padding: 12px;

    > [aria-label='Поля атрибутов'] {
        display: grid;
        gap: 12px;
        margin-block-end: 12px;
    }

    > [aria-label='Поля атрибутов'] > div {
        display: grid;
        gap: 6px;
    }

    label {
        display: grid;
        gap: 4px;
    }

    input[type='checkbox'],
    button {
        justify-self: start;
    }

    textarea {
        min-height: 36px;
        resize: vertical;
        padding: 6px 8px;
        color: inherit;
        background: var(--mdx-surface);
        border: 1px solid var(--mdx-border);
        border-radius: 4px;
    }

    &[hidden] {
        display: none;
    }
`;

export function VisualAttributesEditor({
    draft,
    language,
    onApply,
    onClose,
    attributeDefinitions,
    componentLabel,
}: {
    draft: AttributeDraft;
    componentLabel?: string;
    attributeDefinitions?: readonly AttributeDefinition[];
    language?: Extension;
    onApply(source: string, opening: string): Promise<void>;
    onClose(): void;
}) {
    const [value, setValue] = useState(draft.opening);
    const [error, setError] = useState<string>();
    const [fields, setFields] = useState<AttributeField[]>([]);
    const [chosenFields, setChosenFields] = useState<string[]>([]);
    const [rawEdits, setRawEdits] = useState<Record<string, string>>({});
    const valueRef = useRef(value);
    const fieldQueue = useRef<Promise<void>>(Promise.resolve());
    valueRef.current = value;
    useEffect(() => {
        let active = true;

        readAttributeFields(value, attributeDefinitions ?? [])
            .then((next) => {
                if (active) setFields(next);
            })
            .catch(() => {
                if (active) setFields([]);
            });

        return () => {
            active = false;
        };
    }, [value, attributeDefinitions]);
    const setField = (name: string, next: string | number | boolean | undefined) => {
        fieldQueue.current = fieldQueue.current.then(async () => {
            try {
                setRawEdits((edits) => {
                    const nextEdits = { ...edits };
                    delete nextEdits[name];

                    return nextEdits;
                });
                const { current } = valueRef;
                const updated = await setAttributeField(current, name, next);

                if (valueRef.current !== current) return;
                valueRef.current = updated;
                setValue(updated);
                setError(undefined);
            } catch (failure) {
                setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибут');
            }
        });
    };
    const [expanded, setExpanded] = useState(true);
    const [applying, setApplying] = useState(false);
    const draftId = useId();
    const foldLabel = expanded ? 'Свернуть атрибуты' : 'Развернуть атрибуты';
    const displayed = fields.filter((field) => field.present || chosenFields.includes(field.name));
    const available = fields.filter((field) => !field.present && !chosenFields.includes(field.name));
    const extensions = useMemo(
        () => [
            ...(language ? [language] : []),
            keymap.of([{ key: 'Mod-k', run: startCompletion }]),
            linter(
                (view) =>
                    draft.diagnostics(view.state.doc.toString()).map((diagnostic) => ({
                        ...diagnostic,
                        severity: 'error',
                    })),
                { delay: 200 },
            ),
        ],
        [draft, language],
    );

    const apply = async () => {
        await fieldQueue.current;
        let { current } = valueRef;

        try {
            const currentFields = await readAttributeFields(current, attributeDefinitions ?? []);
            current = applyRawAttributeFields(current, currentFields, rawEdits);
        } catch {
            // The syntax checker below reports malformed source.
        }
        const [diagnostic] = draft.diagnostics(current);

        if (diagnostic) {
            setError(diagnostic.message);

            return;
        }
        setApplying(true);
        try {
            await onApply(draft.apply(current), current);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибуты');
        } finally {
            setApplying(false);
        }
    };

    return (
        <LinkControls role="group" aria-label={`Атрибуты компонента ${componentLabel || draft.name}`}>
            <ActionTooltip text={foldLabel}>
                <button
                    type="button"
                    aria-label={foldLabel}
                    aria-expanded={expanded}
                    aria-controls={draftId}
                    onClick={() => setExpanded((current) => !current)}
                >
                    <ActionIcon name={expanded ? 'collapse' : 'expand'} />
                </button>
            </ActionTooltip>
            {!expanded && <span>Атрибуты {componentLabel || draft.name}</span>}
            <Draft id={draftId} hidden={!expanded}>
                {(displayed.length > 0 || available.length > 0) && (
                    <div aria-label="Поля атрибутов">
                        {displayed.map((field) => {
                            const label = field.description?.trim() || field.name;
                            const types = [field.type, ...(field.possibleTypes ?? [])];
                            const isBoolean =
                                types.includes('boolean') &&
                                (!field.possibleValues?.length ||
                                    field.possibleValues.every(
                                        (item) => typeof item === 'boolean' || item === 'true' || item === 'false',
                                    ));
                            const options =
                                field.possibleValues?.filter((item) =>
                                    ['string', 'number', 'boolean'].includes(typeof item),
                                ) ?? [];
                            const disabled = applying || field.complex;
                            let control: React.ReactNode;

                            if (isBoolean) {
                                control = (
                                    <input
                                        id={`${draftId}-${field.name}`}
                                        type="checkbox"
                                        checked={field.value === true}
                                        disabled={disabled}
                                        onChange={(event) => setField(field.name, event.currentTarget.checked)}
                                    />
                                );
                            } else if (options.length) {
                                const selected = field.value === undefined ? '' : JSON.stringify(field.value);
                                control = (
                                    <select
                                        id={`${draftId}-${field.name}`}
                                        value={selected}
                                        disabled={disabled}
                                        onChange={(event) => {
                                            setField(
                                                field.name,
                                                event.currentTarget.value
                                                    ? JSON.parse(event.currentTarget.value)
                                                    : undefined,
                                            );
                                        }}
                                    >
                                        <option value="">{selected === '' ? '✓ ' : ''}Не выбрано</option>
                                        {field.value !== undefined &&
                                            !options.some((option) => JSON.stringify(option) === selected) && (
                                                <option value={selected}>✓ {String(field.value)}</option>
                                            )}
                                        {options.map((option) => (
                                            <option key={JSON.stringify(option)} value={JSON.stringify(option)}>
                                                {JSON.stringify(option) === selected ? '✓ ' : ''}
                                                {field.valueDescriptions
                                                    ?.find((entry) => entry.value === option)
                                                    ?.description?.trim() || String(option)}
                                            </option>
                                        ))}
                                    </select>
                                );
                            } else if (types.includes('string') || types.includes('number')) {
                                const numeric = types.includes('number') && !types.includes('string');
                                control = (
                                    <input
                                        id={`${draftId}-${field.name}`}
                                        type={numeric ? 'number' : 'text'}
                                        value={field.value === undefined ? '' : String(field.value)}
                                        disabled={disabled}
                                        onChange={(event) => {
                                            const text = event.currentTarget.value;

                                            if (numeric && text !== '' && !Number.isFinite(Number(text))) return;
                                            setField(
                                                field.name,
                                                numeric ? (text === '' ? undefined : Number(text)) : text,
                                            );
                                        }}
                                    />
                                );
                            }

                            return (
                                <div key={field.name}>
                                    {control && (
                                        <label htmlFor={`${draftId}-${field.name}`}>
                                            {label} {control}
                                        </label>
                                    )}
                                    {field.present && (
                                        <label htmlFor={`${draftId}-raw-${field.name}`}>
                                            {control ? `Исходный текст: ${label}` : label}
                                            <textarea
                                                id={`${draftId}-raw-${field.name}`}
                                                aria-label={`Исходный текст: ${label}`}
                                                value={rawEdits[field.name] ?? field.raw ?? ''}
                                                disabled={applying}
                                                onChange={(event) => {
                                                    const next = event.currentTarget.value;
                                                    setRawEdits((edits) => ({ ...edits, [field.name]: next }));
                                                }}
                                            />
                                        </label>
                                    )}
                                    {!field.present && field.value === undefined ? (
                                        <span>Не задано</span>
                                    ) : !field.complex && !field.name.startsWith('...#') ? (
                                        <button
                                            type="button"
                                            disabled={applying}
                                            onClick={() => setField(field.name, undefined)}
                                        >
                                            Очистить
                                        </button>
                                    ) : null}
                                </div>
                            );
                        })}
                        {available.length > 0 && (
                            <select
                                aria-label="Добавить атрибут"
                                value=""
                                disabled={applying}
                                onChange={(event) => {
                                    const name = event.currentTarget.value;

                                    if (name) setChosenFields((current) => [...current, name]);
                                }}
                            >
                                <option value="">✓ Добавить атрибут</option>
                                {available.map((field) => (
                                    <option key={field.name} value={field.name}>
                                        {field.description?.trim() || field.name}
                                    </option>
                                ))}
                            </select>
                        )}
                    </div>
                )}
                <CodeMirror
                    aria-label="Открывающий тег компонента"
                    value={value}
                    readOnly={applying}
                    onChange={(next) => {
                        setValue(next);
                        setError(undefined);
                    }}
                    extensions={extensions}
                    basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false }}
                />
            </Draft>
            <ActionTooltip text="Применить атрибуты">
                <button type="button" aria-label="Применить атрибуты" disabled={applying} onClick={apply}>
                    <ActionIcon name="check" />
                </button>
            </ActionTooltip>
            <ActionTooltip text="Закрыть атрибуты">
                <button type="button" aria-label="Закрыть атрибуты" disabled={applying} onClick={onClose}>
                    <ActionIcon name="close" />
                </button>
            </ActionTooltip>
            {error && <span role="alert">{error}</span>}
        </LinkControls>
    );
}
