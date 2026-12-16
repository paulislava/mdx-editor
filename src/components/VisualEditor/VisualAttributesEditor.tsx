import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { EditorView, keymap, tooltips } from '@codemirror/view';
import { autocompletion, startCompletion } from '@codemirror/autocomplete';
import { history, historyKeymap, isolateHistory, standardKeymap } from '@codemirror/commands';
import { linter } from '@codemirror/lint';
import { defaultHighlightStyle, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { json, jsonParseLinter } from '@codemirror/lang-json';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import styled, { css } from 'styled-components';

import { displayName, GRAPHQL_TYPENAME } from '../../utils/componentManifest';
import type {
    AddAttributeProps,
    AttributeApplyProps,
    AttributeControls,
    AttributeDiscardProps,
    AttributeSelectProps,
    AttributeValidationProps,
    MdxRenderError,
} from '../Editor/Editor.types';
import { ActionIcon } from '../Editor/ActionIcon';
import { ActionTooltip } from '../Editor/ActionTooltip';
import { EditorDialog } from '../Editor/EditorErrorDialog';
import { CodeMirror } from '../Editor/Editor.styled';
import { STYLE_TAG } from '../../constants';
import { formatCss, formatJsx } from '../../utils/formatMdx';
import { getMdxErrors } from '../../utils/mdxErrors';

import type { AttributeDraft } from './attributeSource';
import {
    cssAttributeDiagnostics,
    cssAttributeLanguage,
    cssDeclarationsLanguage,
    CssAttributeError,
    formatCssAttribute,
    isCssAttribute,
    readCssAttribute,
} from './attributeCss';
import {
    applyRawAttributeFields,
    formatAttributeJson,
    formatRawAttribute,
    encodeJavascriptAttributeValue,
    javascriptAttributeValue,
    insertRawAttributes,
    isAttributeName,
    quoteAttributeString,
    readAttributeFields,
    renameAttribute,
    reorderAttributeFields,
    setAttributeField,
    type AttributeDefinition,
    type AttributeField,
} from './attributeForm';
import { AttributeSurface, LinkControls } from './VisualEditor.styled';

const AttributeForm = styled(LinkControls)`
    position: relative;

    && button.mdx-attribute-remove {
        color: ${({ theme }) => theme.colors?.danger700 || '#b72b1a'};
        border-color: ${({ theme }) => theme.colors?.danger200 || '#f5c0b8'};
    }

    && button.mdx-attribute-handle {
        cursor: grab;
    }

    && button.mdx-attribute-handle:active {
        cursor: grabbing;
    }

    .mdx-attribute-row[data-drop='before'] {
        box-shadow: 0 -2px ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
    }

    .mdx-attribute-row[data-drop='after'] {
        box-shadow: 0 2px ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
    }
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
        position: relative;
        grid-column: 1 / -1;
        min-width: 0;
        overflow-wrap: anywhere;
        font-size: ${({ theme }) => theme.fontSizes?.[2] || '1.4rem'};
        font-weight: ${({ theme }) => theme.fontWeights?.semiBold || 600};
    }

    .mdx-attribute-row[data-attribute-flag] {
        grid-template-columns: minmax(0, max-content) auto;

        > .mdx-attribute-label {
            grid-column: 1;
        }

        > .mdx-attribute-label + div {
            display: none;
        }
    }

    .mdx-attribute-error {
        grid-column: 1;
        color: ${({ theme }) => theme.colors?.danger600 || '#d02b20'};
    }

    && .mdx-attribute-name {
        position: absolute;
        inset: 0;
        width: 100%;
        opacity: 0;
        padding-inline: 2px;
        border-color: transparent;
        background: transparent;
        font: inherit;
    }

    && .mdx-attribute-name:focus {
        opacity: 1;
        border-color: var(--mdx-accent);
    }

    .mdx-attribute-label:focus-within > span {
        visibility: hidden;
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

    && .mdx-attribute-opening-editor {
        margin: 0;
        max-height: none;
        overflow: visible;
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
const cssAutocompletion = autocompletion();
const foldableValue = [indentOnInput(), foldGutter(), keymap.of(foldKeymap)];
const javascriptExtensions = [javascriptLanguage.configure({ top: 'SingleExpression' }), ...foldableValue];
const jsonExtensions = [json(), ...foldableValue, linter(jsonParseLinter(), { delay: 200 })];

function unindentCssDeclarations(source: string): string {
    let quote = '';
    let comment = false;
    let escaped = false;
    let lineStart = true;
    let result = '';
    for (let i = 0; i < source.length; i++) {
        if (lineStart && !quote && !comment && source.slice(i, i + 2) === '  ') i += 2;
        const char = source[i];

        if (char === undefined) break;
        result += char;

        if (quote) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === quote) quote = '';
        } else if (comment) {
            if (char === '*' && source[i + 1] === '/') {
                result += '/';
                i++;
                comment = false;
            }
        } else if (char === '/' && source[i + 1] === '*') {
            result += '*';
            i++;
            comment = true;
        } else if (char === '"' || char === "'") quote = char;
        lineStart = char === '\n';
    }

    return result;
}

function AttributeValueEditor({
    label,
    value,
    disabled,
    onChange,
    language,
    placeholder,
    jsonMode,
    javascriptMode,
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
    javascriptMode?: boolean;
    errorId?: string;
    onCreateEditor?(editor: EditorView): void;
    tooltipExtension?: Extension;
}) {
    const formatField = useMemo(() => {
        if (!language && !javascriptMode) return [];
        const run = (view: EditorView) => {
            const original = view.state.doc.toString();
            const format = async () => {
                if (language === cssDeclarationsLanguage) {
                    const result = await formatCss(`x {\n${original}\n}`);

                    return unindentCssDeclarations(result.replace(/^x\s*\{\s*\n/, '').replace(/\n\}\s*$/, ''));
                }

                if (language) return (await formatCss(original)).trimEnd();

                if (javascriptMode) {
                    if (/^\s*\.\.\./.test(original)) {
                        const result = await formatJsx(`const __mdx = ({${original}});`);

                        return result
                            .trim()
                            .replace(/^const __mdx = \{\s*/, '')
                            .replace(/\s*\};$/, '');
                    }
                    const result = await formatJsx(`const __mdx = (${original});`);

                    return result
                        .trim()
                        .replace(/^const __mdx = /, '')
                        .replace(/;$/, '');
                }

                return original;
            };
            format()
                .then((formatted) => {
                    if (view.state.doc.toString() !== original || formatted === original) return;
                    const selection = view.state.selection.main;
                    const position = (offset: number) => {
                        const count = original.slice(0, offset).replace(/[\s;]/g, '').length;

                        if (!count) return 0;
                        let seen = 0;
                        for (let i = 0; i < formatted.length; i++) {
                            if (!/[\s;]/.test(formatted[i]) && ++seen === count) return i + 1;
                        }

                        return formatted.length;
                    };
                    view.dispatch({
                        changes: { from: 0, to: original.length, insert: formatted },
                        selection: { anchor: position(selection.anchor), head: position(selection.head) },
                        annotations: isolateHistory.of('full'),
                    });
                })
                .catch(() => {});

            return true;
        };

        return keymap.of([
            { key: 'Cmd-h', run },
            { key: 'Ctrl-h', run },
        ]);
    }, [language, javascriptMode]);
    const extensions = useMemo(
        () => [
            EditorView.contentAttributes.of({
                'aria-label': label,
                ...(errorId && { 'aria-invalid': 'true', 'aria-describedby': errorId }),
            }),
            EditorView.lineWrapping,
            history(),
            keymap.of([...historyKeymap, ...standardKeymap]),
            formatField,
            valueHighlighting,
            ...(tooltipExtension ? [tooltipExtension] : []),
            ...(jsonMode ? jsonExtensions : []),
            ...(javascriptMode ? javascriptExtensions : []),
            ...(language
                ? [
                      language,
                      cssAutocompletion,
                      linter(
                          (view) =>
                              cssAttributeDiagnostics(view.state.doc.toString(), language === cssDeclarationsLanguage),
                          { delay: 200 },
                      ),
                  ]
                : []),
        ],
        [label, jsonMode, javascriptMode, language, errorId, tooltipExtension, formatField],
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

const ValidationActions = styled(DiscardActions)`
    button:first-child {
        background: #4945ff;
        color: #fff;
    }

    button:last-child {
        background: #d02b20;
        color: #fff;
    }
`;

function ConfirmValidation({ errors, sourceMode, onCancel, onContinue }: AttributeValidationProps) {
    return (
        <EditorDialog title="Ошибки MDX" onClose={onCancel}>
            <ol>
                {errors.map(({ message, line }, index) => (
                    <li key={`${index}-${message}`}>
                        {line ? `Строка ${line}. ` : ''}
                        {message}
                    </li>
                ))}
            </ol>
            {sourceMode && <p>MDX откроется в режиме кода.</p>}
            <ValidationActions>
                <button type="button" onClick={onCancel}>
                    Вернуться к правкам
                </button>
                <button type="button" onClick={onContinue}>
                    Всё равно применить
                </button>
            </ValidationActions>
        </EditorDialog>
    );
}

type DeletedAttribute = {
    name: string;
    index: number;
    chosen: boolean;
    rawMode: boolean;
    raw?: string;
    json?: string;
    label?: string;
    input?: string;
};

type AttributeCandidate = {
    source: string;
    opening: string;
    componentName?: string;
    sourceMode: boolean;
};

function isFunctionAttribute(field: AttributeDefinition): boolean {
    return [field.type, ...(field.possibleTypes ?? [])].includes('function') || /^on[A-Z]/.test(field.name);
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
    validatePreview,
    baseline,
    onApplySource,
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
    onApplySource?(source: string): void;
    baseline?: string;
    validatePreview?(before: string, after: string, signal: AbortSignal): Promise<MdxRenderError[]>;
    onClose(): void;
}) {
    const [value, setValue] = useState(draft.opening);
    const [openingPreview, setOpeningPreview] = useState<{ base: string; rendered: string; build: unknown }>();
    const [tooltipHost, setTooltipHost] = useState<HTMLDivElement | null>(null);
    const [componentName, setComponentName] = useState(initialComponentName ?? '');
    const [error, setError] = useState<string>();
    const [confirming, setConfirming] = useState(false);
    const [validation, setValidation] = useState<{
        candidate: AttributeCandidate;
        errors: MdxRenderError[];
        validator: typeof validatePreview;
    }>();
    const validationRequest = useRef<AbortController>();
    const [fields, setFields] = useState<AttributeField[]>([]);
    const [chosenFields, setChosenFields] = useState<string[]>([]);
    const [fieldOrder, setFieldOrder] = useState<string[]>();
    const [deletedFields, setDeletedFields] = useState<DeletedAttribute[]>([]);
    const [dropTarget, setDropTarget] = useState<{ name: string; before: boolean }>();
    const draggedField = useRef<string>();
    const formRef = useRef<HTMLDivElement>(null);
    const [removed, setRemoved] = useState<string[]>([]);
    const [renames, setRenames] = useState(() => new Map<string, string>());
    const [editingName, setEditingName] = useState<string>();
    const [rawMode, setRawMode] = useState<string[]>([]);
    const [jsonEdits, setJsonEdits] = useState<Record<string, string>>({});
    const [rawEdits, setRawEdits] = useState<Record<string, string>>({});
    const [scalarInputs, setScalarInputs] = useState<Record<string, string>>({});
    const [pendingScalars, setPendingScalars] = useState(0);
    const [convertingRaw, setConvertingRaw] = useState(false);
    const valueRef = useRef(value);
    const setOpeningValue = (opening: string) => {
        valueRef.current = opening;
        setValue(opening);
    };
    const pendingValueFocus = useRef<string>();
    const fieldQueue = useRef<Promise<void>>(Promise.resolve());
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
    const clearScalarInput = (name: string) => {
        setScalarInputs((current) => {
            if (!Object.prototype.hasOwnProperty.call(current, name)) return current;
            const next = { ...current };
            delete next[name];

            return next;
        });
    };
    const setField = (name: string, next: string | number | boolean | undefined, asFlag = false) => {
        if (asFlag) clearScalarInput(name);
        setPendingScalars((count) => count + 1);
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
        setRemoved((names) => names.filter((fieldName) => fieldName !== name));

        if (asFlag) setRawMode((currentFields) => currentFields.filter((field) => field !== name));

        fieldQueue.current = fieldQueue.current.then(async () => {
            try {
                const { current } = valueRef;
                const updated = await setAttributeField(current, name, next, asFlag);

                if (valueRef.current !== current) return;
                setOpeningValue(updated);
                setError(undefined);
            } catch (failure) {
                clearScalarInput(name);
                setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибут');
            } finally {
                setPendingScalars((count) => count - 1);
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
    const naturalFields = [
        ...fields.filter((field) => (field.present || field.required) && !chosenFields.includes(field.name)),
        ...chosenFields.map(
            (name): AttributeField =>
                fields.find((field) => field.name === name) ?? {
                    name,
                    value: undefined,
                    present: false,
                    complex: true,
                },
        ),
    ]
        .filter((field) => field.required || !removed.includes(field.name))
        .map((field) =>
            removed.includes(field.name)
                ? { ...field, value: undefined, present: false, complex: false, json: undefined, raw: undefined }
                : field,
        );
    const displayed = fieldOrder
        ? [
              ...fieldOrder.flatMap((name) => naturalFields.filter((field) => field.name === name)),
              ...naturalFields.filter((field) => !fieldOrder.includes(field.name)),
          ]
        : naturalFields;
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
        Boolean(fieldOrder) ||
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
                (raw !== undefined &&
                    raw !==
                        (isCssAttribute(draft.name, field.name)
                            ? readCssAttribute(field).text
                            : javascriptAttributeValue(field))) ||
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
        async (opening: string, forPreview = false) => {
            const cssValueOf = async (name: string, field: AttributeField | undefined, raw: string) => {
                if (!forPreview && cssAttributeDiagnostics(raw, draft.name !== STYLE_TAG).length) {
                    throw new CssAttributeError(name);
                }
                try {
                    return await formatCssAttribute(draft.name, field, raw);
                } catch (failure) {
                    if (!forPreview) throw failure;

                    return quoteAttributeString(raw, true);
                }
            };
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

                        if (raw !== undefined && isCssAttribute(draft.name, name)) {
                            const cssValue = await cssValueOf(name, field, raw);

                            return [name, cssValue ? await formatRawAttribute(newName, cssValue) : ''] as const;
                        }

                        if (jsonValue || raw !== undefined) {
                            const edit = jsonValue ?? (await encodeJavascriptAttributeValue(raw ?? ''));
                            const replacement = isAttributeName(name)
                                ? await formatRawAttribute(newName, edit, forPreview)
                                : edit;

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
                    : [
                          {
                              name: nameOf(name),
                              originalName: name,
                              raw,
                              javascript: Object.prototype.hasOwnProperty.call(rawEdits, name),
                          },
                      ];
            });

            const preparedAdditions = await Promise.all(
                additions.map(async (entry) => {
                    if (isCssAttribute(draft.name, entry.originalName)) {
                        const raw = await cssValueOf(entry.name, undefined, entry.raw);

                        return raw ? { ...entry, raw } : undefined;
                    }

                    if (entry.javascript) {
                        const raw = await encodeJavascriptAttributeValue(entry.raw);

                        return raw ? { ...entry, raw } : undefined;
                    }
                    const definition = currentFields.find(({ name }) => name === entry.originalName);

                    return isFunctionAttribute(definition ?? { name: entry.originalName }) ? undefined : entry;
                }),
            );

            const complete = await insertRawAttributes(
                edited,
                preparedAdditions.filter((entry) => entry !== undefined),
                forPreview,
            );

            if (!fieldOrder) return complete;
            const spreadNames = new Map(
                currentFields
                    .filter(({ name }) => name.startsWith('...#') && !removed.includes(name))
                    .map(({ name }, index) => [name, `...#${index + 1}`]),
            );
            const order = fieldOrder
                .filter((name) => !removed.includes(name))
                .map((name) => spreadNames.get(name) ?? nameOf(name));

            return reorderAttributeFields(complete, order).catch((failure) => {
                if (!forPreview) throw failure;

                return complete;
            });
        },
        [attributeDefinitions, chosenFields, draft.name, fieldOrder, jsonEdits, rawEdits, removed, renames],
    );
    const hasPendingEdits =
        Boolean(fieldOrder) ||
        chosenFields.length > 0 ||
        removed.length > 0 ||
        renames.size > 0 ||
        Object.keys(rawEdits).length > 0 ||
        Object.keys(jsonEdits).length > 0;

    useEffect(() => {
        if (!hasPendingEdits) return undefined;
        let active = true;

        buildOpening(value, true)
            .then((rendered) => {
                if (active) setOpeningPreview({ base: value, rendered, build: buildOpening });
            })
            .catch(() => {
                // Keep the last valid preview while the form contains an incomplete value.
            });

        return () => {
            active = false;
        };
    }, [value, buildOpening, hasPendingEdits]);

    useEffect(
        () => () => {
            validationRequest.current?.abort();
            validationRequest.current = undefined;
        },
        [validatePreview],
    );

    const commit = async ({ source, opening, componentName: title, sourceMode }: AttributeCandidate) => {
        if (sourceMode) onApplySource?.(source);
        else await onApply(source, opening, title);
    };

    const currentValidation = validation?.validator === validatePreview ? validation : undefined;
    const currentPreview = openingPreview?.base === value && openingPreview?.build === buildOpening;
    const apply = async () => {
        if (applying || convertingRaw || currentValidation || validationRequest.current) return;
        const request = new AbortController();
        validationRequest.current = request;
        setApplying(true);
        setError(undefined);

        try {
            await fieldQueue.current;
            const current = hasPendingEdits ? await buildOpening(valueRef.current) : valueRef.current;
            const diagnostics = draft.diagnostics(current);

            if (
                diagnostics.length &&
                (!onApplySource || hasPendingEdits || nameChanged || diagnostics.some((item) => !item.allowSource))
            ) {
                throw new Error(diagnostics[0].message);
            }

            if (!diagnostics.length) {
                const candidates = await readAttributeFields(current, []);
                const previousCss = new Map(
                    (await readAttributeFields(draft.opening, []))
                        .filter((field) => field.present && isCssAttribute(draft.name, field.name))
                        .map((field) => [field.name, readCssAttribute(field).text]),
                );

                candidates
                    .filter((field) => field.present && isCssAttribute(draft.name, field.name))
                    .forEach((field) => {
                        const cssValue = readCssAttribute(field);

                        if (
                            cssValue.supported &&
                            cssValue.text !== previousCss.get(field.name) &&
                            cssAttributeDiagnostics(cssValue.text, draft.name !== STYLE_TAG).length
                        ) {
                            throw new CssAttributeError(field.name);
                        }
                    });
            }
            const opening = diagnostics.length ? current : await draft.format(current, formatJsx);
            const source = draft.replaceOpening(opening);
            const original = baseline ?? draft.replaceOpening(draft.opening);
            const [previous, next, preview] = await Promise.all([
                getMdxErrors(original, []),
                getMdxErrors(source, []),
                diagnostics.length ? [] : validatePreview?.(original, source, request.signal) ?? [],
            ]);
            const priorMessages = previous.map(({ message }) => message);
            const errors = next.filter(({ message }) => {
                const index = priorMessages.indexOf(message);

                if (index < 0) return true;
                priorMessages.splice(index, 1);

                return false;
            });
            errors.push(...preview.filter(({ message }) => !errors.some((item) => item.message === message)));
            for (const { message } of diagnostics) {
                if (!errors.some((item) => item.message === message)) errors.push({ message });
            }

            if (request.signal.aborted) return;
            const candidate = {
                source,
                opening,
                componentName: nameChanged ? componentName : undefined,
                sourceMode: diagnostics.length > 0,
            };

            if (errors.length) setValidation({ candidate, errors, validator: validatePreview });
            else await commit(candidate);
        } catch (failure) {
            if (!request.signal.aborted) {
                if (failure instanceof CssAttributeError && controls?.notifyError) {
                    controls.notifyError(failure.message);
                } else {
                    setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибуты');
                }
            }
        } finally {
            if (validationRequest.current === request) validationRequest.current = undefined;
            setApplying(false);
        }
    };

    const acceptValidation = async () => {
        if (!currentValidation || applying) return;
        setApplying(true);
        setValidation(undefined);

        try {
            await commit(currentValidation.candidate);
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

        if (definition && !isCssAttribute(draft.name, name) && isBooleanAttribute(definition)) {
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
        const { name } = field;
        setDeletedFields((edits) => [
            ...edits,
            {
                name,
                index: displayed.findIndex((item) => item.name === name),
                chosen: chosenFields.includes(name),
                rawMode: rawMode.includes(name),
                raw: rawEdits[name],
                json: jsonEdits[name],
                label: renames.get(name),
                input: scalarInputs[name],
            },
        ]);
        formRef.current?.focus();
        clearScalarInput(field.name);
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

    const undoRemoval = () => {
        const deleted = deletedFields[deletedFields.length - 1];

        if (!deleted) return;
        const { name } = deleted;
        setDeletedFields((edits) => edits.slice(0, -1));
        setRemoved((names) => names.filter((item) => item !== name));

        if (deleted.chosen) setChosenFields((names) => (names.includes(name) ? names : [...names, name]));

        if (deleted.rawMode) setRawMode((names) => [...names, name]);
        const { raw, json: jsonSource, label, input } = deleted;

        if (raw !== undefined) setRawEdits((edits) => ({ ...edits, [name]: raw }));

        if (jsonSource !== undefined) setJsonEdits((edits) => ({ ...edits, [name]: jsonSource }));

        if (label !== undefined) setRenames((edits) => new Map(edits).set(name, label));

        if (input !== undefined) setScalarInputs((edits) => ({ ...edits, [name]: input }));
        const order = displayed.map((item) => item.name).filter((item) => item !== name);
        order.splice(deleted.index, 0, name);
        setFieldOrder(order);
    };

    const moveField = (name: string, target: string, before: boolean) => {
        if (name === target) return;
        const order = displayed.map((item) => item.name).filter((item) => item !== name);
        const index = order.indexOf(target);

        if (index < 0) return;
        order.splice(index + (before ? 0 : 1), 0, name);
        setFieldOrder(order);
    };

    const toggleRaw = async (field: AttributeField) => {
        if (convertingRaw || pendingScalars) return;
        const { name } = field;
        clearScalarInput(name);

        if (!rawMode.includes(name)) {
            if (Object.prototype.hasOwnProperty.call(jsonEdits, name)) {
                try {
                    const raw = formatAttributeJson(jsonEdits[name], jsonKind(field) ?? 'either').slice(1, -1);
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
            setConvertingRaw(true);

            try {
                const currentFields = await readAttributeFields(opening, attributeDefinitions ?? []);
                const raw = await encodeJavascriptAttributeValue(rawEdits[name]);
                const updated = field.present
                    ? applyRawAttributeFields(opening, currentFields, {
                          [name]: await formatRawAttribute(name, raw),
                      })
                    : await insertRawAttributes(opening, [{ name, raw }]);
                const [diagnostic] = draft.diagnostics(updated);

                if (diagnostic) throw new Error(diagnostic.message);

                if (opening !== valueRef.current) return;
                setOpeningValue(updated);
                setRawEdits((edits) => {
                    const next = { ...edits };
                    delete next[name];

                    return next;
                });
            } catch (failure) {
                setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибут');

                return;
            } finally {
                setConvertingRaw(false);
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
        <AttributeForm
            ref={formRef}
            tabIndex={-1}
            onKeyDown={(event) => {
                if (
                    (event.ctrlKey || event.metaKey) &&
                    !event.altKey &&
                    !event.shiftKey &&
                    event.key.toLowerCase() === 'z' &&
                    deletedFields.length &&
                    !applying &&
                    !convertingRaw &&
                    !(
                        event.target instanceof HTMLElement &&
                        event.target.closest('input, textarea, [contenteditable="true"]')
                    )
                ) {
                    event.preventDefault();
                    event.stopPropagation();
                    undoRemoval();
                }
            }}
            role="group"
            aria-label={title}
        >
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
                        const label = displayName(field.name, field.description);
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
                            disabled: applying || convertingRaw,
                            onChange: () => setField(field.name, flag !== true, true),
                        };
                        const options =
                            field.possibleValues?.filter((item) =>
                                ['string', 'number', 'boolean'].includes(typeof item),
                            ) ?? [];
                        const disabled = applying || convertingRaw || field.complex;
                        const kind = jsonKind(field);
                        const cssValue = isCssAttribute(draft.name, field.name) ? readCssAttribute(field) : undefined;
                        const functionOnly = isFunctionAttribute(field);
                        const booleanOnly = !cssValue && !functionOnly && isBooleanAttribute(field) && !field.complex;
                        let control: React.ReactNode;

                        if (!cssValue && !booleanOnly && kind && !field.complex) {
                            control = (
                                <AttributeValueEditor
                                    label={`JSON-значение: ${label}`}
                                    value={
                                        Object.prototype.hasOwnProperty.call(jsonEdits, field.name)
                                            ? jsonEdits[field.name]
                                            : JSON.stringify(field.json ?? (kind === 'array' ? [] : {}), null, 2)
                                    }
                                    disabled={applying || convertingRaw}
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
                                label: displayName(
                                    String(option),
                                    field.valueDescriptions?.find((entry) => entry.value === option)?.description,
                                ),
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
                                value:
                                    scalarInputs[field.name] ??
                                    (flag !== undefined || field.value === undefined ? '' : String(field.value)),
                                disabled,
                                errorId,
                                onChange: (text: string) => {
                                    if (numeric && text !== '' && !Number.isFinite(Number(text))) return;

                                    setScalarInputs((current) => ({ ...current, [field.name]: text }));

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

                        const showRaw =
                            functionOnly || rawMode.includes(field.name) || field.complex || (!booleanOnly && !control);
                        const rawLabel = field.present ? `Исходный текст: ${label}` : `JSX-значение: ${label}`;
                        const toggleLabel = showRaw ? `Показать поле: ${label}` : `Редактировать JSX: ${label}`;

                        return (
                            <div
                                key={field.name}
                                className="mdx-attribute-row"
                                data-attribute-flag={booleanOnly && !showRaw ? '' : undefined}
                                data-drop={
                                    dropTarget?.name === field.name
                                        ? dropTarget.before
                                            ? 'before'
                                            : 'after'
                                        : undefined
                                }
                                onDragOverCapture={(event) => {
                                    const name = draggedField.current;

                                    if (!name) return;
                                    event.preventDefault();
                                    event.stopPropagation();

                                    if (name === field.name) {
                                        setDropTarget(undefined);

                                        return;
                                    }
                                    event.dataTransfer.dropEffect = 'move';
                                    const { top, height } = event.currentTarget.getBoundingClientRect();
                                    setDropTarget({ name: field.name, before: event.clientY < top + height / 2 });
                                }}
                                onDropCapture={(event) => {
                                    const name = draggedField.current;

                                    if (!name) return;
                                    event.preventDefault();
                                    event.stopPropagation();
                                    const { top, height } = event.currentTarget.getBoundingClientRect();
                                    moveField(name, field.name, event.clientY < top + height / 2);
                                    draggedField.current = undefined;
                                    setDropTarget(undefined);
                                }}
                            >
                                <div className="mdx-attribute-label">
                                    <span>{renames.get(field.name) ?? label}</span>
                                    {isAttributeName(field.name) && !field.required ? (
                                        <input
                                            className="mdx-attribute-name"
                                            aria-label={`Имя атрибута: ${field.name}`}
                                            title={field.description || undefined}
                                            value={
                                                renames.get(field.name) ??
                                                (editingName === field.name ? field.name : label)
                                            }
                                            disabled={applying || convertingRaw}
                                            onFocus={() => setEditingName(field.name)}
                                            onBlur={() => setEditingName(undefined)}
                                            onChange={(event) => {
                                                const name = event.currentTarget.value;
                                                setRenames((current) => new Map(current).set(field.name, name));
                                            }}
                                        />
                                    ) : null}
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
                                    {cssValue ? (
                                        <>
                                            <AttributeValueEditor
                                                label={`CSS: ${label}`}
                                                value={rawEdits[field.name] ?? cssValue.text}
                                                disabled={applying || convertingRaw || !cssValue.supported}
                                                errorId={errorId}
                                                language={
                                                    draft.name === STYLE_TAG
                                                        ? cssAttributeLanguage
                                                        : cssDeclarationsLanguage
                                                }
                                                tooltipExtension={tooltipExtension}
                                                onCreateEditor={(view) => focusAddedValue(field.name, view.contentDOM)}
                                                onChange={(next) => {
                                                    setRemoved((names) => names.filter((name) => name !== field.name));
                                                    setRawEdits((edits) => ({ ...edits, [field.name]: next }));
                                                }}
                                            />
                                            {!cssValue.supported && (
                                                <div>Выражение JavaScript можно изменить в открывающем теге.</div>
                                            )}
                                        </>
                                    ) : showRaw ? (
                                        <AttributeValueEditor
                                            label={rawLabel}
                                            value={
                                                Object.prototype.hasOwnProperty.call(rawEdits, field.name)
                                                    ? rawEdits[field.name]
                                                    : javascriptAttributeValue(field)
                                            }
                                            placeholder="Выражение JavaScript"
                                            disabled={applying || convertingRaw}
                                            errorId={errorId}
                                            javascriptMode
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
                                    {!cssValue && !functionOnly && isAttributeName(field.name) && (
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
                                                        disabled={applying || convertingRaw}
                                                        onChange={flagCheckbox.onChange}
                                                    />
                                                )}
                                            </span>
                                        </Tooltip>
                                    )}
                                    {!cssValue && !functionOnly && (control || booleanOnly) && !field.complex && (
                                        <Tooltip text={toggleLabel}>
                                            <button
                                                type="button"
                                                aria-label={toggleLabel}
                                                aria-pressed={showRaw}
                                                disabled={applying || convertingRaw}
                                                onClick={() => toggleRaw(field)}
                                            >
                                                <ActionIcon name={showRaw ? 'attributes' : 'code'} />
                                            </button>
                                        </Tooltip>
                                    )}
                                    <Tooltip text={`Удалить: ${label}`}>
                                        <button
                                            type="button"
                                            className="mdx-attribute-remove"
                                            aria-label={`Удалить: ${label}`}
                                            disabled={applying || convertingRaw}
                                            onClick={() => remove(field)}
                                        >
                                            <ActionIcon name="remove" />
                                        </button>
                                    </Tooltip>
                                    <Tooltip text={`Переместить: ${label}`}>
                                        <button
                                            type="button"
                                            className="mdx-attribute-handle"
                                            aria-label={`Переместить: ${label}`}
                                            aria-keyshortcuts="ArrowUp ArrowDown"
                                            disabled={applying || convertingRaw || displayed.length < 2}
                                            draggable
                                            onDragStart={(event) => {
                                                draggedField.current = field.name;
                                                event.dataTransfer.effectAllowed = 'move';
                                                event.dataTransfer.setData('application/x-mdx-attribute', field.name);
                                                const row = event.currentTarget.closest('.mdx-attribute-row');

                                                if (row) {
                                                    const { left, top } = row.getBoundingClientRect();
                                                    event.dataTransfer.setDragImage(
                                                        row,
                                                        event.clientX - left,
                                                        event.clientY - top,
                                                    );
                                                }
                                            }}
                                            onDragEnd={() => {
                                                draggedField.current = undefined;
                                                setDropTarget(undefined);
                                            }}
                                            onKeyDown={(event) => {
                                                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                                                event.preventDefault();
                                                const before = event.key === 'ArrowUp';
                                                const index = displayed.findIndex((item) => item.name === field.name);
                                                const next = displayed[index + (before ? -1 : 1)];

                                                if (next) moveField(field.name, next.name, before);
                                            }}
                                        >
                                            <ActionIcon name="drag" />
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
                        disabled={applying || convertingRaw}
                        options={available.map((field) => ({
                            value: field.name,
                            label: displayName(field.name, field.description),
                        }))}
                        onChange={addAttribute}
                    />
                </div>
                <CodeMirror
                    className="mdx-attribute-opening-editor"
                    aria-label="Открывающий тег компонента"
                    value={hasPendingEdits && openingPreview ? openingPreview.rendered : value}
                    readOnly={applying || convertingRaw || pendingScalars > 0 || (hasPendingEdits && !currentPreview)}
                    onChange={(next) => {
                        setOpeningValue(next);
                        setOpeningPreview(undefined);
                        setChosenFields([]);
                        setFieldOrder(undefined);
                        setDeletedFields([]);
                        setRemoved([]);
                        setRenames(new Map());
                        setScalarInputs({});
                        setRawEdits({});
                        setJsonEdits({});
                        setError(undefined);
                    }}
                    extensions={extensions}
                    basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false }}
                />
            </Draft>
            <Apply
                disabled={
                    (!creating && !hasChanges && !missingRequired.size && pendingScalars === 0) ||
                    applying ||
                    convertingRaw
                }
                hasFieldErrors={Boolean(missingRequired.size)}
                onClick={apply}
            />
            {(!inDialog || !controls?.dialog) && (
                <Tooltip text="Закрыть атрибуты">
                    <button
                        type="button"
                        aria-label="Закрыть атрибуты"
                        disabled={applying || convertingRaw}
                        onClick={requestClose}
                    >
                        <ActionIcon name="close" />
                    </button>
                </Tooltip>
            )}
            {error && (controls?.alert?.(error, () => setError(undefined)) ?? <span role="alert">{error}</span>)}
        </AttributeForm>
    );
    const confirmation = confirming && <Confirm onCancel={() => setConfirming(false)} onDiscard={onClose} />;
    const Validate = controls?.confirmValidation ?? ConfirmValidation;
    const validationDialog = currentValidation && (
        <Validate
            errors={currentValidation.errors}
            sourceMode={currentValidation.candidate.sourceMode}
            onCancel={() => setValidation(undefined)}
            onContinue={acceptValidation}
        />
    );

    if (inDialog) {
        return (
            <Dialog title={title} onClose={requestClose}>
                <AttributeSurface>{body}</AttributeSurface>
                {confirmation}
                {validationDialog}
            </Dialog>
        );
    }

    return (
        <>
            {body}
            {confirmation}
            {validationDialog}
        </>
    );
}
