import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { startCompletion } from '@codemirror/autocomplete';
import { linter } from '@codemirror/lint';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { json, jsonParseLinter } from '@codemirror/lang-json';
import styled from 'styled-components';

import type {
    AddAttributeProps,
    AttributeApplyProps,
    AttributeControls,
    AttributeDiscardProps,
    AttributeSelectProps,
} from '../Editor/Editor.types';
import { ActionIcon } from '../Editor/ActionIcon';
import { ActionTooltip } from '../Editor/ActionTooltip';
import { EditorDialog } from '../Editor/EditorErrorDialog';
import { CodeMirror } from '../Editor/Editor.styled';

import type { AttributeDraft } from './attributeSource';
import {
    applyRawAttributeFields,
    formatAttributeJson,
    formatRawAttribute,
    insertRawAttributes,
    isAttributeName,
    rawAttributeValue,
    readAttributeFields,
    renameAttribute,
    setAttributeField,
    type AttributeDefinition,
    type AttributeField,
} from './attributeForm';
import { AttributeSurface, LinkControls } from './VisualEditor.styled';

const Draft = styled.div`
    flex: 0 0 100%;
    order: -1;
    max-height: min(60vh, 520px);
    overflow: auto;
    padding: 0 2px 4px;

    > [aria-label='Поля атрибутов'] {
        display: grid;
        gap: 12px;
        margin-block-end: 12px;
    }

    .mdx-attribute-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: 4px 8px;
    }

    .mdx-attribute-label {
        grid-column: 1 / -1;
    }

    .mdx-attribute-error {
        grid-column: 1;
        color: ${({ theme }) => theme.colors?.danger600 || '#d02b20'};
    }

    && .mdx-attribute-name {
        width: min(100%, 280px);
        min-height: 24px;
        padding-inline: 2px;
        border-color: transparent;
        background: transparent;
    }

    && .mdx-attribute-name:focus-visible {
        border-color: var(--mdx-accent);
    }

    .mdx-attribute-actions {
        display: flex;
        align-items: center;
        gap: 4px;
    }

    .mdx-attribute-actions [data-mdx-flag] {
        display: inline-grid;
        place-items: center;
        min-width: 24px;
    }

    .mdx-attribute-actions [data-mdx-flag='false'] [role='checkbox'] {
        color: #fff;
        background: ${({ theme }) => theme.colors?.danger600 || '#d02b20'};
        border-color: ${({ theme }) => theme.colors?.danger600 || '#d02b20'};
    }

    .mdx-attribute-actions [data-mdx-flag='false'] input {
        accent-color: ${({ theme }) => theme.colors?.danger600 || '#d02b20'};
    }

    label {
        display: grid;
        gap: 4px;
    }

    input[type='checkbox'],
    button {
        justify-self: start;
    }

    .mdx-attribute-value-editor {
        min-width: 0;
        margin: 0;
        overflow: auto;
        border: 1px solid var(--mdx-border);
        border-radius: 4px;
    }

    .mdx-attribute-opening-editor {
        margin: 0;
    }
`;

function AttributeSelect({ id, label, value, options, disabled, errorId, onChange }: AttributeSelectProps) {
    return (
        <select
            id={id}
            aria-label={label}
            value={value}
            disabled={disabled}
            aria-invalid={errorId ? true : undefined}
            aria-describedby={errorId}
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

function AddAttribute({ id, label, options, disabled, onChange }: AddAttributeProps) {
    const [query, setQuery] = useState('');

    return (
        <div>
            <input
                id={id}
                aria-label={label}
                placeholder={label}
                list={`${id}-options`}
                value={query}
                disabled={disabled}
                onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <datalist id={`${id}-options`}>
                {options.map((option) => (
                    <option key={option.value} value={option.value} label={option.label} />
                ))}
            </datalist>
            <button
                type="button"
                disabled={disabled || !query.trim()}
                onClick={() => {
                    onChange(options.find((option) => option.label === query)?.value ?? query);
                    setQuery('');
                }}
            >
                Добавить
            </button>
        </div>
    );
}

const valueHighlighting = syntaxHighlighting(defaultHighlightStyle, { fallback: true });
const jsonExtensions = [json(), linter(jsonParseLinter(), { delay: 200 })];

function AttributeValueEditor({
    label,
    value,
    disabled,
    onChange,
    language,
    placeholder,
    jsonMode,
    errorId,
}: {
    label: string;
    value: string;
    disabled: boolean;
    onChange(value: string): void;
    language?: Extension;
    placeholder?: string;
    jsonMode?: boolean;
    errorId?: string;
}) {
    const extensions = useMemo(
        () => [
            EditorView.contentAttributes.of({
                'aria-label': label,
                ...(errorId && { 'aria-invalid': 'true', 'aria-describedby': errorId }),
            }),
            EditorView.lineWrapping,
            valueHighlighting,
            ...(jsonMode ? jsonExtensions : language ? [language] : []),
        ],
        [label, jsonMode, language, errorId],
    );

    return (
        <CodeMirror
            className="mdx-attribute-value-editor"
            value={value}
            readOnly={disabled}
            onChange={onChange}
            placeholder={placeholder}
            extensions={extensions}
            basicSetup={false}
        />
    );
}

function jsonKind(field: AttributeField): 'array' | 'object' | 'either' | undefined {
    const types = [field.type, ...(field.possibleTypes ?? [])];

    if (types.includes('array') && types.includes('object')) return 'either';

    if (types.includes('array') || Array.isArray(field.json)) return 'array';

    if (types.includes('object') || field.json) return 'object';

    return undefined;
}

const ApplyButton = styled.button<{ $hasFieldErrors?: boolean }>`
    &&:enabled {
        color: #fff;
        background: ${({ $hasFieldErrors, theme }) =>
            $hasFieldErrors ? theme.colors?.danger600 || '#d02b20' : 'var(--mdx-accent)'};
        border-color: transparent;
    }
`;

function AttributeApply({ disabled, hasFieldErrors, onClick }: AttributeApplyProps) {
    return (
        <ApplyButton
            type="button"
            aria-label="Применить атрибуты"
            disabled={disabled}
            data-mdx-field-errors={hasFieldErrors || undefined}
            $hasFieldErrors={hasFieldErrors}
            onClick={onClick}
        >
            Применить
        </ApplyButton>
    );
}

const DiscardActions = styled.div`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;

    button {
        padding: 6px 10px;
        color: inherit;
        background: transparent;
        border: 1px solid ${({ theme }) => theme.colors?.neutral300 || '#c0c0cf'};
        border-radius: 4px;
        cursor: pointer;
    }
`;

function ConfirmDiscard({ onCancel, onDiscard }: AttributeDiscardProps) {
    return (
        <EditorDialog
            compact
            title="Закрыть без сохранения?"
            message="Изменения атрибутов будут потеряны."
            onClose={onCancel}
        >
            <DiscardActions>
                <button type="button" onClick={onCancel}>
                    Продолжить редактирование
                </button>
                <button type="button" onClick={onDiscard}>
                    Закрыть без сохранения
                </button>
            </DiscardActions>
        </EditorDialog>
    );
}

export function VisualAttributesEditor({
    inDialog,
    draft,
    controls,
    language,
    onApply,
    onClose,
    attributeDefinitions,
    componentLabel,
    creating,
}: {
    inDialog?: boolean;
    creating?: boolean;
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
    const [confirming, setConfirming] = useState(false);
    const [fields, setFields] = useState<AttributeField[]>([]);
    const [chosenFields, setChosenFields] = useState<string[]>([]);
    const [removed, setRemoved] = useState<string[]>([]);
    const [renames, setRenames] = useState(() => new Map<string, string>());
    const [editingName, setEditingName] = useState<string>();
    const [rawMode, setRawMode] = useState<string[]>([]);
    const [jsonEdits, setJsonEdits] = useState<Record<string, string>>({});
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
    const setField = (name: string, next: string | number | boolean | undefined, asFlag = false) => {
        fieldQueue.current = fieldQueue.current.then(async () => {
            try {
                setRawEdits((edits) => {
                    const nextEdits = { ...edits };
                    delete nextEdits[name];

                    return nextEdits;
                });
                setJsonEdits((edits) => {
                    const nextEdits = { ...edits };
                    delete nextEdits[name];

                    return nextEdits;
                });
                const { current } = valueRef;
                const updated = await setAttributeField(current, name, next, asFlag);

                if (valueRef.current !== current) return;
                valueRef.current = updated;
                setValue(updated);
                setRemoved((names) => names.filter((fieldName) => fieldName !== name));

                if (asFlag) setRawMode((currentFields) => currentFields.filter((field) => field !== name));
                setError(undefined);
            } catch (failure) {
                setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибут');
            }
        });
    };
    const Dialog = controls?.dialog ?? EditorDialog;
    const Confirm = controls?.confirmDiscard ?? ConfirmDiscard;
    const Apply = controls?.apply ?? AttributeApply;
    const Select = controls?.select ?? AttributeSelect;
    const Add = controls?.add ?? AddAttribute;
    const Tooltip = controls?.tooltip ?? ActionTooltip;
    const [applying, setApplying] = useState(false);
    const draftId = useId();
    const visibleNames = [...fields.filter(({ required }) => required).map(({ name }) => name), ...chosenFields];
    const displayed = [
        ...fields.filter((field) => field.present || visibleNames.includes(field.name)),
        ...visibleNames
            .filter((name) => !fields.some((field) => field.name === name))
            .map((name): AttributeField => ({ name, value: undefined, present: false, complex: true })),
    ]
        .filter((field) => field.required || !removed.includes(field.name))
        .map((field) =>
            removed.includes(field.name)
                ? { ...field, value: undefined, present: false, complex: false, json: undefined, raw: undefined }
                : field,
        );
    const missingRequired = new Set(
        displayed
            .filter((field) => {
                if (!field.required) return false;
                const draftValue = rawEdits[field.name] ?? jsonEdits[field.name];

                if (draftValue !== undefined) return !draftValue.trim() || /^(["'])\s*\1$/.test(draftValue.trim());

                return !field.present || (typeof field.value === 'string' && !field.value.trim());
            })
            .map(({ name }) => name),
    );
    const available = fields.filter(
        (field) => (!field.present || removed.includes(field.name)) && !visibleNames.includes(field.name),
    );
    const hasChanges =
        value !== draft.opening ||
        removed.length > 0 ||
        chosenFields.some((name) => !fields.some((field) => field.name === name && field.present)) ||
        displayed.some((field) => {
            const name = renames.get(field.name);
            const raw = Object.prototype.hasOwnProperty.call(rawEdits, field.name) ? rawEdits[field.name] : undefined;
            const jsonValue = Object.prototype.hasOwnProperty.call(jsonEdits, field.name)
                ? jsonEdits[field.name]
                : undefined;

            return (
                (name !== undefined && name.trim() !== field.name) ||
                (raw !== undefined && raw !== rawAttributeValue(field)) ||
                (jsonValue !== undefined && jsonValue !== JSON.stringify(field.json, null, 2))
            );
        });
    const extensions = useMemo(
        () => [
            ...(language ? [language] : []),
            EditorView.lineWrapping,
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

    const requestClose = async () => {
        if (applying || confirming) return;
        await fieldQueue.current;

        if (hasChanges || valueRef.current !== draft.opening) setConfirming(true);
        else onClose();
    };

    const apply = async () => {
        if (applying) return;
        await fieldQueue.current;
        let { current } = valueRef;

        try {
            const currentFields = await readAttributeFields(current, attributeDefinitions ?? []);
            const jsonValues = new Map(
                displayed.flatMap((field) =>
                    Object.prototype.hasOwnProperty.call(jsonEdits, field.name)
                        ? [
                              [
                                  field.name,
                                  formatAttributeJson(jsonEdits[field.name], jsonKind(field) ?? 'either'),
                              ] as const,
                          ]
                        : [],
                ),
            );
            const nameOf = (name: string) => (renames.get(name) ?? name).trim();
            const replacements = await Promise.all(
                currentFields
                    .filter((field) => field.present)
                    .map(async (field) => {
                        const { name } = field;

                        if (removed.includes(name)) return [name, ''] as const;
                        const newName = nameOf(name);
                        const raw = Object.prototype.hasOwnProperty.call(rawEdits, name) ? rawEdits[name] : undefined;
                        const jsonValue = jsonValues.get(name);

                        if (jsonValue || raw !== undefined) {
                            const edit = jsonValue ?? raw ?? '';
                            const replacement = isAttributeName(name) ? await formatRawAttribute(newName, edit) : edit;

                            return [name, replacement] as const;
                        }

                        if (newName !== name) return [name, renameAttribute(field, newName)] as const;

                        return undefined;
                    }),
            );
            const edits = Object.fromEntries(replacements.filter((entry) => entry !== undefined));
            current = applyRawAttributeFields(current, currentFields, edits);

            const additions = visibleNames.flatMap((name) => {
                if (
                    !chosenFields.includes(name) &&
                    !jsonValues.has(name) &&
                    !Object.prototype.hasOwnProperty.call(rawEdits, name)
                ) {
                    return [];
                }
                const raw = Object.prototype.hasOwnProperty.call(rawEdits, name)
                    ? rawEdits[name]
                    : jsonValues.get(name) ?? '';

                return currentFields.some((field) => field.name === name && field.present)
                    ? []
                    : [{ name: nameOf(name), raw }];
            });
            current = await insertRawAttributes(current, additions);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибуты');

            return;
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

    const addAttribute = (input: string) => {
        const name = input.trim();

        if (!isAttributeName(name)) {
            setError('Введите допустимое имя атрибута');

            return;
        }

        if (displayed.some((field) => field.name === name)) {
            setError(`Атрибут ${name} уже есть`);

            return;
        }
        setChosenFields((current) => [...current.filter((field) => field !== name), name]);
        setRemoved((current) => current.filter((field) => field !== name));
        setError(undefined);
    };

    const remove = (field: AttributeField) => {
        setChosenFields((current) => current.filter((name) => name !== field.name));
        setRawMode((current) => current.filter((name) => name !== field.name));
        setRenames((current) => {
            const next = new Map(current);
            next.delete(field.name);

            return next;
        });
        setJsonEdits((edits) => {
            const next = { ...edits };
            delete next[field.name];

            return next;
        });
        setRawEdits((edits) => {
            const next = { ...edits };
            delete next[field.name];

            return next;
        });

        if (field.present) setRemoved((current) => [...current, field.name]);
        setError(undefined);
    };

    const toggleRaw = async (field: AttributeField) => {
        const { name } = field;

        if (!rawMode.includes(name)) {
            if (Object.prototype.hasOwnProperty.call(jsonEdits, name)) {
                try {
                    const raw = formatAttributeJson(jsonEdits[name], jsonKind(field) ?? 'either');
                    setRawEdits((edits) => ({ ...edits, [name]: raw }));
                    setJsonEdits((edits) => {
                        const next = { ...edits };
                        delete next[name];

                        return next;
                    });
                } catch (failure) {
                    setError(failure instanceof Error ? failure.message : 'Некорректное значение JSON');

                    return;
                }
            }
            setRawMode((current) => [...current, name]);

            return;
        }

        if (Object.prototype.hasOwnProperty.call(rawEdits, name)) {
            const opening = valueRef.current;

            try {
                const currentFields = await readAttributeFields(opening, attributeDefinitions ?? []);
                const updated = field.present
                    ? applyRawAttributeFields(opening, currentFields, {
                          [name]: await formatRawAttribute(name, rawEdits[name]),
                      })
                    : await insertRawAttributes(opening, [{ name, raw: rawEdits[name] }]);
                const [diagnostic] = draft.diagnostics(updated);

                if (diagnostic) throw new Error(diagnostic.message);

                if (opening !== valueRef.current) return;
                setValue(updated);
                setRawEdits((edits) => {
                    const next = { ...edits };
                    delete next[name];

                    return next;
                });
            } catch (failure) {
                setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибут');

                return;
            }
        }
        setRawMode((current) => current.filter((fieldName) => fieldName !== name));
        setError(undefined);
    };

    const title = `Атрибуты компонента ${componentLabel || draft.name}`;
    const body = (
        <LinkControls role="group" aria-label={title}>
            <Draft>
                <div aria-label="Поля атрибутов">
                    {displayed.map((field) => {
                        const errorId = missingRequired.has(field.name) ? `${draftId}-error-${field.name}` : undefined;
                        const label = field.description?.trim() || field.name;
                        const inferred = field.value === undefined ? undefined : typeof field.value;
                        const types = [field.type ?? inferred, ...(field.possibleTypes ?? [])];
                        const flag =
                            typeof field.value === 'boolean' &&
                            !Object.prototype.hasOwnProperty.call(rawEdits, field.name) &&
                            !Object.prototype.hasOwnProperty.call(jsonEdits, field.name)
                                ? field.value
                                : undefined;
                        const flagLabel = `Флаг: ${label}`;
                        const flagCheckbox = {
                            label: flagLabel,
                            checked: flag === true,
                            indeterminate: flag === false,
                            disabled: applying,
                            onChange: () => setField(field.name, flag !== true, true),
                        };
                        const options =
                            field.possibleValues?.filter((item) =>
                                ['string', 'number', 'boolean'].includes(typeof item),
                            ) ?? [];
                        const disabled = applying || field.complex;
                        const kind = jsonKind(field);
                        let control: React.ReactNode;

                        if (kind && !field.complex) {
                            control = (
                                <AttributeValueEditor
                                    label={`JSON-значение: ${label}`}
                                    value={
                                        Object.prototype.hasOwnProperty.call(jsonEdits, field.name)
                                            ? jsonEdits[field.name]
                                            : JSON.stringify(field.json ?? (kind === 'array' ? [] : {}), null, 2)
                                    }
                                    disabled={applying}
                                    errorId={errorId}
                                    jsonMode
                                    onChange={(next) => {
                                        setRemoved((names) => names.filter((name) => name !== field.name));
                                        setJsonEdits((edits) => ({ ...edits, [field.name]: next }));
                                    }}
                                />
                            );
                        } else if (options.length) {
                            const selected =
                                flag !== undefined || field.value === undefined ? '' : JSON.stringify(field.value);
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
                                    errorId={errorId}
                                    options={[{ value: '', label: 'Не выбрано' }, ...choices]}
                                    onChange={(next) => setField(field.name, next ? JSON.parse(next) : undefined)}
                                />
                            );
                        } else if (
                            types.includes('string') ||
                            types.includes('number') ||
                            types.includes('boolean') ||
                            (field.present && !field.complex)
                        ) {
                            const numeric = types.includes('number') && !types.includes('string');
                            const input = {
                                id: `${draftId}-${field.name}`,
                                type: numeric ? ('number' as const) : ('text' as const),
                                label,
                                value: flag !== undefined || field.value === undefined ? '' : String(field.value),
                                disabled,
                                errorId,
                                onChange: (text: string) => {
                                    if (numeric && text !== '' && !Number.isFinite(Number(text))) return;

                                    if (!numeric) setField(field.name, text);
                                    else setField(field.name, text === '' ? undefined : Number(text));
                                },
                            };
                            control = controls?.input ? (
                                controls.input(input)
                            ) : (
                                <input
                                    id={input.id}
                                    aria-label={label}
                                    type={input.type}
                                    value={input.value}
                                    disabled={input.disabled}
                                    aria-invalid={errorId ? true : undefined}
                                    aria-describedby={errorId}
                                    onChange={(event) => input.onChange(event.currentTarget.value)}
                                />
                            );
                        }

                        const showRaw = !control || field.complex || rawMode.includes(field.name);
                        const rawLabel = field.present ? `Исходный текст: ${label}` : `JSX-значение: ${label}`;
                        const toggleLabel = showRaw ? `Показать поле: ${label}` : `Редактировать JSX: ${label}`;

                        return (
                            <div key={field.name} className="mdx-attribute-row">
                                <div className="mdx-attribute-label">
                                    {isAttributeName(field.name) && !field.required ? (
                                        <input
                                            className="mdx-attribute-name"
                                            aria-label={`Имя атрибута: ${field.name}`}
                                            title={field.description || undefined}
                                            value={
                                                renames.get(field.name) ??
                                                (editingName === field.name ? field.name : label)
                                            }
                                            disabled={applying}
                                            onFocus={() => setEditingName(field.name)}
                                            onBlur={() => setEditingName(undefined)}
                                            onChange={(event) => {
                                                const name = event.currentTarget.value;
                                                setRenames((current) => new Map(current).set(field.name, name));
                                            }}
                                        />
                                    ) : (
                                        <span>{label}</span>
                                    )}
                                </div>
                                <div>
                                    {showRaw ? (
                                        <AttributeValueEditor
                                            label={rawLabel}
                                            value={
                                                Object.prototype.hasOwnProperty.call(rawEdits, field.name)
                                                    ? rawEdits[field.name]
                                                    : rawAttributeValue(field)
                                            }
                                            placeholder="Текст, число, {выражение} или пусто"
                                            disabled={applying}
                                            errorId={errorId}
                                            language={language}
                                            onChange={(next) => {
                                                setRemoved((names) => names.filter((name) => name !== field.name));
                                                setRawEdits((edits) => ({ ...edits, [field.name]: next }));
                                            }}
                                        />
                                    ) : (
                                        control
                                    )}
                                </div>
                                <div className="mdx-attribute-actions">
                                    {isAttributeName(field.name) && (
                                        <Tooltip text={flag === true ? 'Установить false' : 'Установить true'}>
                                            <span data-mdx-flag={flag === undefined ? 'unset' : String(flag)}>
                                                {controls?.checkbox ? (
                                                    controls.checkbox(flagCheckbox)
                                                ) : (
                                                    <input
                                                        type="checkbox"
                                                        ref={(input) => {
                                                            if (input) input.indeterminate = flagCheckbox.indeterminate;
                                                        }}
                                                        aria-label={flagLabel}
                                                        checked={flagCheckbox.checked}
                                                        disabled={applying}
                                                        onChange={flagCheckbox.onChange}
                                                    />
                                                )}
                                            </span>
                                        </Tooltip>
                                    )}
                                    {control && !field.complex && (
                                        <Tooltip text={toggleLabel}>
                                            <button
                                                type="button"
                                                aria-label={toggleLabel}
                                                aria-pressed={showRaw}
                                                disabled={applying}
                                                onClick={() => toggleRaw(field)}
                                            >
                                                <ActionIcon name={showRaw ? 'attributes' : 'code'} />
                                            </button>
                                        </Tooltip>
                                    )}
                                    <Tooltip text={`Удалить: ${label}`}>
                                        <button
                                            type="button"
                                            aria-label={`Удалить: ${label}`}
                                            disabled={applying}
                                            onClick={() => remove(field)}
                                        >
                                            <ActionIcon name="remove" />
                                        </button>
                                    </Tooltip>
                                </div>
                                {errorId && (
                                    <div id={errorId} className="mdx-attribute-error" role="alert">
                                        {controls?.fieldError?.('Обязательный атрибут') ?? 'Обязательный атрибут'}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    <Add
                        id={`${draftId}-add`}
                        label="Добавить атрибут"
                        disabled={applying}
                        options={available.map((field) => ({
                            value: field.name,
                            label: field.description?.trim() || field.name,
                        }))}
                        onChange={addAttribute}
                    />
                </div>
                <CodeMirror
                    className="mdx-attribute-opening-editor"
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
            <Apply
                disabled={(!creating && !hasChanges && !missingRequired.size) || applying}
                hasFieldErrors={Boolean(missingRequired.size)}
                onClick={apply}
            />
            {(!inDialog || !controls?.dialog) && (
                <Tooltip text="Закрыть атрибуты">
                    <button type="button" aria-label="Закрыть атрибуты" disabled={applying} onClick={requestClose}>
                        <ActionIcon name="close" />
                    </button>
                </Tooltip>
            )}
            {error && <span role="alert">{error}</span>}
        </LinkControls>
    );
    const confirmation = confirming && <Confirm onCancel={() => setConfirming(false)} onDiscard={onClose} />;

    if (inDialog) {
        return (
            <Dialog title={title} onClose={requestClose}>
                <AttributeSurface>{body}</AttributeSurface>
                {confirmation}
            </Dialog>
        );
    }

    return (
        <>
            {body}
            {confirmation}
        </>
    );
}
