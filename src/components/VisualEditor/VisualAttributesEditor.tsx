import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { startCompletion } from '@codemirror/autocomplete';
import { linter } from '@codemirror/lint';
import styled from 'styled-components';

import type { AttributeControls, AttributeSelectProps } from '../Editor/Editor.types';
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
`;

function AttributeSelect({ id, label, value, options, disabled, onChange }: AttributeSelectProps) {
    return (
        <select
            id={id}
            aria-label={label}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.currentTarget.value)}
        >
            {options.map((option) => (
                <option key={option.value} value={option.value}>
                    {option.value === value ? '✓ ' : ''}
                    {option.label}
                </option>
            ))}
        </select>
    );
}

export function VisualAttributesEditor({
    draft,
    controls,
    language,
    onApply,
    onClose,
    attributeDefinitions,
    componentLabel,
}: {
    draft: AttributeDraft;
    controls?: AttributeControls;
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
    const Select = controls?.select ?? AttributeSelect;
    const [applying, setApplying] = useState(false);
    const draftId = useId();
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
            <Draft>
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
                                const checkbox = {
                                    id: `${draftId}-${field.name}`,
                                    label,
                                    checked: field.value === true,
                                    disabled,
                                    onChange: (checked: boolean) => setField(field.name, checked),
                                };
                                control = controls?.checkbox ? (
                                    controls.checkbox(checkbox)
                                ) : (
                                    <input
                                        id={checkbox.id}
                                        type="checkbox"
                                        checked={checkbox.checked}
                                        disabled={checkbox.disabled}
                                        onChange={(event) => checkbox.onChange(event.currentTarget.checked)}
                                    />
                                );
                            } else if (options.length) {
                                const selected = field.value === undefined ? '' : JSON.stringify(field.value);
                                const choices = options.map((option) => ({
                                    value: JSON.stringify(option),
                                    label:
                                        field.valueDescriptions
                                            ?.find((entry) => entry.value === option)
                                            ?.description?.trim() || String(option),
                                }));

                                if (selected && !choices.some((option) => option.value === selected)) {
                                    choices.unshift({ value: selected, label: String(field.value) });
                                }

                                control = (
                                    <Select
                                        id={`${draftId}-${field.name}`}
                                        label={label}
                                        value={selected}
                                        disabled={disabled}
                                        options={[{ value: '', label: 'Не выбрано' }, ...choices]}
                                        onChange={(next) => setField(field.name, next ? JSON.parse(next) : undefined)}
                                    />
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
                                        <div>
                                            <label htmlFor={`${draftId}-${field.name}`}>{label}</label>
                                            {control}
                                        </div>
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
                            <Select
                                id={`${draftId}-add`}
                                label="Добавить атрибут"
                                value=""
                                disabled={applying}
                                options={[
                                    { value: '', label: 'Добавить атрибут' },
                                    ...available.map((field) => ({
                                        value: field.name,
                                        label: field.description?.trim() || field.name,
                                    })),
                                ]}
                                onChange={(name) => {
                                    if (name) setChosenFields((current) => [...current, name]);
                                }}
                            />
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
            {!controls?.dialog && (
                <ActionTooltip text="Закрыть атрибуты">
                    <button type="button" aria-label="Закрыть атрибуты" disabled={applying} onClick={onClose}>
                        <ActionIcon name="close" />
                    </button>
                </ActionTooltip>
            )}
            {error && <span role="alert">{error}</span>}
        </LinkControls>
    );
}
