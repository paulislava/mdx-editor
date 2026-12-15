import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { EditorView, keymap, tooltips } from '@codemirror/view';
import { startCompletion } from '@codemirror/autocomplete';
import { linter } from '@codemirror/lint';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { json, jsonParseLinter } from '@codemirror/lang-json';
import styled, { css } from 'styled-components';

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
import { GRAPHQL_TYPENAME } from '../../utils/componentManifest';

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

const AttributeForm = styled(LinkControls)`
    position: relative;
`;

const TooltipLayer = styled.div`
    position: absolute;
    z-index: 2;
    inset: 0;
    pointer-events: none;

    .cm-tooltip {
        pointer-events: auto;
    }
`;

const Draft = styled.div<{ $scroll: boolean }>`
    flex: 0 0 100%;
    order: -1;
    min-width: 0;
    padding: 4px;

    ${({ $scroll }) =>
        $scroll &&
        css`
            max-height: min(60vh, 520px);
            overflow: auto;
        `}

    .mdx-attribute-name-field {
        display: grid;
        gap: 4px;
        margin-block-end: 12px;
    }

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
        font-size: ${({ theme }) => theme.fontSizes?.[2] || '1.4rem'};
        font-weight: ${({ theme }) => theme.fontWeights?.semiBold || 600};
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
        font: inherit;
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
        min-height: 5.4rem;
        margin: 0;
        overflow: auto;
        border: 1px solid var(--mdx-border);
        border-radius: 4px;
    }

    && .mdx-attribute-value-editor .cm-editor {
        font-size: ${({ theme }) => theme.fontSizes?.[2] || '1.4rem'};
        line-height: 2rem;
    }

    && .mdx-attribute-value-editor .cm-content {
        min-height: calc(5.4rem - 2px);
        box-sizing: border-box;
        padding-block: calc((5.4rem - 2px - 2rem) / 2);
    }

    && .mdx-attribute-value-editor .cm-line {
        padding-inline: 1.6rem;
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
                list={options.length ? `${id}-options` : undefined}
                value={query}
                disabled={disabled}
                onChange={(event) => setQuery(event.currentTarget.value)}
            />
            {options.length > 0 && (
                <datalist id={`${id}-options`}>
                    {options.map((option) => (
                        <option key={option.value} value={option.value} label={option.label} />
                    ))}
                </datalist>
            )}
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
    onCreateEditor,
    tooltipExtension,
}: {
    label: string;
    value: string;
    disabled: boolean;
    onChange(value: string): void;
    language?: Extension;
    placeholder?: string;
    jsonMode?: boolean;
    errorId?: string;
    onCreateEditor?(editor: EditorView): void;
    tooltipExtension?: Extension;
}) {
    const extensions = useMemo(
        () => [
            EditorView.contentAttributes.of({
                'aria-label': label,
                ...(errorId && { 'aria-invalid': 'true', 'aria-describedby': errorId }),
            }),
            EditorView.lineWrapping,
            valueHighlighting,
            ...(tooltipExtension ? [tooltipExtension] : []),
            ...(jsonMode ? jsonExtensions : language ? [language] : []),
        ],
        [label, jsonMode, language, errorId, tooltipExtension],
    );

    return (
        <CodeMirror
            className="mdx-attribute-value-editor"
            value={value}
            readOnly={disabled}
            onChange={onChange}
            onCreateEditor={onCreateEditor}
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
                    Продолжить
                </button>
                <button type="button" onClick={onDiscard}>
                    Закрыть
                </button>
            </DiscardActions>
        </EditorDialog>
    );
}

function isBooleanAttribute(field: AttributeDefinition) {
    const types = [field.type, ...(field.possibleTypes ?? [])].filter(Boolean);

    return (
        (types.includes('boolean') || (types.includes('true') && types.includes('false'))) &&
        types.every((type) => ['boolean', 'true', 'false', 'null', 'undefined'].includes(String(type)))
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
    initialComponentName,
    creating,
}: {
    inDialog?: boolean;
    creating?: boolean;
    draft: AttributeDraft;
    controls?: AttributeControls;
    componentLabel?: string;
    initialComponentName?: string;
    attributeDefinitions?: readonly AttributeDefinition[];
    language?: Extension;
    onApply(source: string, opening: string, componentName?: string): Promise<void>;
    onClose(): void;
}) {
    const [value, setValue] = useState(draft.opening);
    const [openingPreview, setOpeningPreview] = useState<{ base: string; rendered: string }>();
    const [tooltipHost, setTooltipHost] = useState<HTMLDivElement | null>(null);
    const [componentName, setComponentName] = useState(initialComponentName ?? '');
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
    const pendingValueFocus = useRef<string>();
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
    const nameChanged = initialComponentName !== undefined && componentName.trim() !== initialComponentName;
    const hasChanges =
        nameChanged ||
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
    const tooltipExtension = useMemo(() => {
        if (!tooltipHost) return undefined;

        return tooltips({
            parent: tooltipHost,
            position: 'absolute',
            tooltipSpace: () => {
                const dialog = tooltipHost.closest('[role="dialog"], dialog');
                const bounds = dialog?.getBoundingClientRect();
                const viewport = tooltipHost.ownerDocument.defaultView ?? window;

                return {
                    top: Math.max(0, bounds?.top ?? 0),
                    left: Math.max(0, bounds?.left ?? 0),
                    bottom: Math.min(viewport.innerHeight, bounds?.bottom ?? viewport.innerHeight),
                    right: Math.min(viewport.innerWidth, bounds?.right ?? viewport.innerWidth),
                };
            },
        });
    }, [tooltipHost]);
    const extensions = useMemo(
        () => [
            ...(language ? [language] : []),
            ...(tooltipExtension ? [tooltipExtension] : []),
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
        [draft, language, tooltipExtension],
    );

    const requestClose = async () => {
        if (applying || confirming) return;
        await fieldQueue.current;

        if (hasChanges || valueRef.current !== draft.opening) setConfirming(true);
        else onClose();
    };

    const buildOpening = useCallback(
        async (opening: string) => {
            const currentFields = await readAttributeFields(opening, attributeDefinitions ?? []);
            const jsonValues = new Map(
                currentFields.flatMap((field) =>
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
            const nameOf = (name: string) => {
                const next = (renames.get(name) ?? name).trim();

                if (next === GRAPHQL_TYPENAME) throw new Error('Введите допустимое имя атрибута');

                return next;
            };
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
            const edited = applyRawAttributeFields(opening, currentFields, edits);

            const namesForAdditions = new Set([
                ...currentFields.filter((field) => field.required).map((field) => field.name),
                ...chosenFields,
            ]);
            const additions = Array.from(namesForAdditions).flatMap((name) => {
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

            return insertRawAttributes(edited, additions);
        },
        [attributeDefinitions, chosenFields, jsonEdits, rawEdits, removed, renames],
    );
    const hasPendingEdits =
        chosenFields.length > 0 ||
        removed.length > 0 ||
        renames.size > 0 ||
        Object.keys(rawEdits).length > 0 ||
        Object.keys(jsonEdits).length > 0;

    useEffect(() => {
        if (!hasPendingEdits) return undefined;
        let active = true;

        buildOpening(value)
            .then((rendered) => {
                if (active) setOpeningPreview({ base: value, rendered });
            })
            .catch(() => {
                // Keep the last valid preview while the form contains an incomplete value.
            });

        return () => {
            active = false;
        };
    }, [value, buildOpening, hasPendingEdits]);

    const apply = async () => {
        if (applying) return;
        await fieldQueue.current;
        let current: string;

        try {
            current = await buildOpening(valueRef.current);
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
            await onApply(draft.apply(current), current, nameChanged ? componentName : undefined);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибуты');
        } finally {
            setApplying(false);
        }
    };

    const addAttribute = (input: string) => {
        const name = input.trim();

        if (!isAttributeName(name) || name === GRAPHQL_TYPENAME) {
            setError('Введите допустимое имя атрибута');

            return;
        }

        if (displayed.some((field) => field.name === name)) {
            setError(`Атрибут ${name} уже есть`);

            return;
        }
        pendingValueFocus.current = name;
        setChosenFields((current) => [...current.filter((field) => field !== name), name]);
        setRemoved((current) => current.filter((field) => field !== name));
        const definition =
            fields.find((field) => field.name === name) ?? attributeDefinitions?.find((field) => field.name === name);

        if (definition && isBooleanAttribute(definition)) {
            setField(name, true, true);
        }
        setError(undefined);
    };

    const focusAddedValue = (name: string, target: HTMLElement | null | undefined) => {
        if (pendingValueFocus.current !== name || !target) return;

        pendingValueFocus.current = undefined;
        target.focus();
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

    const caption = initialComponentName ? `${draft.name} · ${initialComponentName}` : componentLabel || draft.name;
    const title = `Атрибуты компонента ${caption}`;
    const nameInput = {
        id: `${draftId}-component-name`,
        type: 'text' as const,
        multiline: false,
        label: 'Название компонента',
        value: componentName,
        disabled: applying,
        onChange(next: string) {
            setComponentName(next);
            setError(undefined);
        },
    };
    const body = (
        <AttributeForm role="group" aria-label={title}>
            <TooltipLayer ref={setTooltipHost} />
            <Draft $scroll={!inDialog || !controls?.dialog}>
                {initialComponentName !== undefined && (
                    <div className="mdx-attribute-name-field">
                        <label htmlFor={nameInput.id} className="mdx-attribute-label">
                            {nameInput.label}
                        </label>
                        {controls?.input ? (
                            controls.input(nameInput)
                        ) : (
                            <input
                                id={nameInput.id}
                                aria-label={nameInput.label}
                                value={nameInput.value}
                                disabled={nameInput.disabled}
                                onChange={(event) => nameInput.onChange(event.currentTarget.value)}
                            />
                        )}
                    </div>
                )}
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
                        const booleanOnly = isBooleanAttribute(field) && !field.complex;
                        let control: React.ReactNode;

                        if (!booleanOnly && kind && !field.complex) {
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
                                    tooltipExtension={tooltipExtension}
                                    onCreateEditor={(view) => focusAddedValue(field.name, view.contentDOM)}
                                    onChange={(next) => {
                                        setRemoved((names) => names.filter((name) => name !== field.name));
                                        setJsonEdits((edits) => ({ ...edits, [field.name]: next }));
                                    }}
                                />
                            );
                        } else if (!booleanOnly && options.length) {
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
                                    allowCustomValue={types.includes('string')}
                                    onChange={(next) => setField(field.name, next ? JSON.parse(next) : undefined)}
                                />
                            );
                        } else if (
                            !booleanOnly &&
                            (types.includes('string') ||
                                types.includes('number') ||
                                types.includes('boolean') ||
                                (field.present && !field.complex))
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

                        const showRaw = rawMode.includes(field.name) || field.complex || (!booleanOnly && !control);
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
                                <div
                                    ref={(container) => {
                                        if (pendingValueFocus.current !== field.name) return;
                                        focusAddedValue(
                                            field.name,
                                            container?.querySelector<HTMLElement>(
                                                '[role="combobox"], input:not([type="hidden"]), select, textarea',
                                            ),
                                        );
                                    }}
                                >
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
                                            tooltipExtension={tooltipExtension}
                                            onCreateEditor={(view) => focusAddedValue(field.name, view.contentDOM)}
                                            onChange={(next) => {
                                                setRemoved((names) => names.filter((name) => name !== field.name));
                                                setRawEdits((edits) => ({ ...edits, [field.name]: next }));
                                            }}
                                        />
                                    ) : (
                                        control
                                    )}
                                </div>
                                <div
                                    className="mdx-attribute-actions"
                                    ref={(container) => {
                                        if (!booleanOnly) return;
                                        focusAddedValue(
                                            field.name,
                                            container?.querySelector<HTMLElement>(
                                                '[role="checkbox"], input[type="checkbox"]',
                                            ),
                                        );
                                    }}
                                >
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
                                    {(control || booleanOnly) && !field.complex && (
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
                    value={hasPendingEdits && openingPreview?.base === value ? openingPreview.rendered : value}
                    readOnly={applying}
                    onChange={(next) => {
                        valueRef.current = next;
                        setValue(next);
                        setOpeningPreview(undefined);
                        setChosenFields([]);
                        setRemoved([]);
                        setRenames(new Map());
                        setRawEdits({});
                        setJsonEdits({});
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
            {error && (controls?.alert?.(error, () => setError(undefined)) ?? <span role="alert">{error}</span>)}
        </AttributeForm>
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
