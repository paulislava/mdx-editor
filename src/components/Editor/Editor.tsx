import React, { FC, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { keymap, type ViewUpdate } from '@codemirror/view';
import { startCompletion, nextSnippetField } from '@codemirror/autocomplete';
import PropTypes from 'prop-types';
import { TagSpec, html, htmlLanguage } from '@codemirror/lang-html';
import { cssLanguage } from '@codemirror/lang-css';
import { ReactCodeMirrorRef } from '@uiw/react-codemirror';

import formatText, { formatMdx } from '../../utils/format';
import completions from '../../utils/completions';
import mdxLinter, { getMdxAutofixErrors, getMdxErrors } from '../../utils/mdxLinter';
import { createAutoFixAdapter } from '../../utils/autoFixAdapter';
import { getKeyboardShortcuts } from '../../utils/keyboardShortcuts';
import { componentAttributes } from '../../utils/componentManifest';
import { createFragmentReference } from '../../utils/fragmentMarker';
import { expandFragmentPreview } from '../../utils/fragmentPreview';
import { validateAttributePreview } from '../../utils/validateAttributePreview';
import { getPreviewOrigin } from '../../utils/getPreviewOrigin';
import { highlightChanges, changesHoverTooltip, changesDataField } from '../../extensions';
import { canonicalAutoFix, normalizeLineBreaks, useAutoFix } from '../../hooks/useAutoFix';
import { CHILDREN_PROP, STYLE_TAG } from '../../constants';
import { FragmentsPopupButton } from '../FragmentsPopup/FragmentsPopupButton';
import { PreviewPopupButton } from '../PreviewPopup/PreviewPopupButton';
import { useMdxRenderLinter } from '../../hooks/useMdxRenderLinter';
import { useNativeFullscreen } from '../../hooks/useNativeFullscreen';
import { VisualEditor } from '../VisualEditor/VisualEditor';
import type { FragmentInsertion } from '../VisualEditor/VisualEditor';
import type { SourceCursor } from '../VisualEditor/cursor';

import { ActionTooltip } from './ActionTooltip';
import { EditorDialog, EditorErrorDialog } from './EditorErrorDialog';
import { ActionIcon } from './ActionIcon';
import { LinkDialog } from './LinkDialog';
import { createSourceLinkEdit, type LinkEdit } from './linkSource';
import * as S from './Editor.styled';
import { EditorProps, Fragment, MdxRenderError } from './Editor.types';

const EditorInner: FC<EditorProps> = ({
    onChange,
    value,
    disabled,
    name,
    label,
    fragments,
    renderFragmentAction,
    components,
    componentsLoading,
    previewUrl,
    toolbarActions,
    autoFixUrl,
    autoFixAdapter: customAdapter,
    onAutoFixError,
    renderAutoFixError,
    renderErrorsDialog,
    visualModeEnabled = false,
    defaultVisualMode = false,
    onVisualModeChange,
    visualLabelId,
    attributeControls,
    renderHeadingSelect,
    keys,
}) => {
    const onEditorChange = useCallback(
        (newValue: string) => {
            onChange({ target: { name, value: newValue } });
        },
        [onChange, name],
    );
    const onSourceChange = useCallback(
        (source: string, update: ViewUpdate) => {
            if (update.transactions.some((transaction) => transaction.annotation(canonicalAutoFix))) return;
            onEditorChange(source);
        },
        [onEditorChange],
    );

    const ref = useRef<ReactCodeMirrorRef>(null);
    const previewRef = useRef<HTMLIFrameElement>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const restoreEditorSize = useCallback(() => setFullscreen(false), []);
    const { enter: enterNativeFullscreen, exit: exitNativeFullscreen } = useNativeFullscreen(restoreEditorSize);
    const closeFullscreen = useCallback(() => {
        restoreEditorSize();
        exitNativeFullscreen();
    }, [exitNativeFullscreen, restoreEditorSize]);
    const toggleFullscreen = () => {
        if (fullscreen) closeFullscreen();
        else {
            setFullscreen(true);
            enterNativeFullscreen();
        }
    };
    useEffect(() => {
        if (!fullscreen) return undefined;
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;

            if (event.target instanceof Element && event.target.closest('dialog, [role="dialog"], [role="listbox"]')) {
                return;
            }
            closeFullscreen();
        };
        document.addEventListener('keydown', handleEscape);

        return () => document.removeEventListener('keydown', handleEscape);
    }, [fullscreen, closeFullscreen]);
    const [visualMode, setVisualMode] = useState<boolean>();
    const [isOpeningVisual, setIsOpeningVisual] = useState(false);
    const visualOpening = useRef<object | null>(null);
    const latestSource = useRef(value);
    latestSource.current = value;
    useLayoutEffect(
        () => () => {
            visualOpening.current = null;
        },
        [],
    );
    const [visualError, setVisualError] = useState<string | null>(null);
    const [errorsOpen, setErrorsOpen] = useState(false);
    const [sourceLink, setSourceLink] = useState<{ source: string; edit: LinkEdit }>();
    const [sourceLinkError, setSourceLinkError] = useState<string>();
    const [diagnostics, setDiagnostics] = useState<{
        value: typeof value;
        previewUrl?: string;
        renderErrors: MdxRenderError[];
        errors: Awaited<ReturnType<typeof getMdxErrors>>;
        countAnimation: number;
    }>();
    const [showFixDetails, setShowFixDetails] = useState(false);
    const [fragmentInsertion, setFragmentInsertion] = useState<FragmentInsertion>();
    const pendingFragmentPosition = useRef<number>();
    const visualFragmentPosition = useRef<() => number | undefined>();
    const [preview, setPreview] = useState<{
        input: string;
        catalogue: Fragment[];
        url: string;
        result: Awaited<ReturnType<typeof expandFragmentPreview>>;
    }>();
    const isVisual = visualModeEnabled && (visualMode ?? defaultVisualMode);
    const visibleFragments = useMemo(
        () => (isVisual ? fragments?.filter((fragment) => createFragmentReference(fragment.documentId)) : fragments),
        [fragments, isVisual],
    );
    const sourceValue = useMemo(
        () => (visualModeEnabled && value != null ? normalizeLineBreaks(value) : value ?? undefined),
        [value, visualModeEnabled],
    );
    const fragmentHandled = useCallback(() => setFragmentInsertion(undefined), []);

    const validateAttributeCandidate = useCallback(
        async (before: string, after: string, signal: AbortSignal) => {
            if (!previewUrl || !getPreviewOrigin(previewUrl) || before === after) return [];
            const expand = async (source: string) =>
                fragments?.length && source.includes('mdx-fragment:')
                    ? (await expandFragmentPreview(source, fragments)).source
                    : source;

            try {
                const [baseline, candidate] = await Promise.all([expand(before), expand(after)]);
                const messages = await validateAttributePreview(previewUrl, baseline, candidate, signal);

                return Array.from(new Set(messages)).map((message) => ({ message }));
            } catch {
                return [];
            }
        },
        [previewUrl, fragments],
    );

    useEffect(() => {
        const input = value ?? '';

        if (!previewUrl || !fragments?.length || !input.includes('mdx-fragment:')) return undefined;

        let active = true;
        expandFragmentPreview(input, fragments).then(
            (result) => {
                if (active) setPreview({ input, result, catalogue: fragments, url: previewUrl });
            },
            () => {
                if (active) setPreview(undefined);
            },
        );

        return () => {
            active = false;
        };
    }, [value, fragments, previewUrl]);
    const expansion =
        preview?.input === value && preview?.catalogue === fragments && preview?.url === previewUrl
            ? preview?.result
            : undefined;

    const handleVisualError = useCallback((message: string) => {
        setVisualError(message);
        setVisualMode(false);
    }, []);

    const adapter = useMemo(() => {
        if (customAdapter) return customAdapter;

        if (autoFixUrl) return createAutoFixAdapter(autoFixUrl);

        return null;
    }, [customAdapter, autoFixUrl]);

    const {
        isFixing,
        error: autoFixError,
        dismissError,
        fixAll,
        fixError,
    } = useAutoFix(
        adapter,
        value ?? '',
        onEditorChange,
        ref,
        onAutoFixError,
        disabled ?? false,
        visualModeEnabled ? undefined : formatMdx,
        visualModeEnabled,
    );

    const { renderLinter, renderErrors, retainedReport, isRenderReportCurrent } = useMdxRenderLinter(
        value,
        previewRef,
        adapter ? fixError : undefined,
        previewUrl,
        expansion,
        !isVisual,
    );
    const displayedReport = isVisual ? retainedReport : undefined;
    const diagnosticSource = displayedReport ? displayedReport.value : value;
    const previewErrors = displayedReport?.errors ?? renderErrors;
    useEffect(() => {
        let active = true;
        getMdxErrors(diagnosticSource ?? '', previewErrors, true).then(
            (errors) => {
                if (!active) return;
                setDiagnostics((previous) => {
                    const previousAnimation = previous?.countAnimation ?? 0;
                    const countChanged =
                        displayedReport &&
                        previous?.renderErrors !== previewErrors &&
                        previous?.errors.length !== errors.length;

                    const animateCount = errors.length > 0 && displayedReport;

                    return {
                        value: diagnosticSource,
                        previewUrl,
                        renderErrors: previewErrors,
                        errors,
                        countAnimation: animateCount ? previousAnimation + Number(Boolean(countChanged)) : 0,
                    };
                });
            },
            () => {
                if (active) setDiagnostics(undefined);
            },
        );

        return () => {
            active = false;
        };
    }, [diagnosticSource, displayedReport, previewErrors, previewUrl]);
    const diagnosticsCurrent =
        diagnostics?.value === value &&
        diagnostics?.previewUrl === previewUrl &&
        diagnostics?.renderErrors === renderErrors;
    const displayedErrors =
        diagnostics && (diagnosticsCurrent || (isVisual && diagnostics.previewUrl === previewUrl))
            ? diagnostics.errors
            : [];
    const hasMdxErrors = displayedErrors.some((diagnostic) => diagnostic.type !== 'warning');
    const diagnosticsLabel = hasMdxErrors ? 'Ошибки MDX' : 'Предупреждения MDX';

    const [extraTags, nestedAttributes] = useMemo(() => {
        if (!components) {
            return [];
        }

        const nestedAttrs: {
            name: string;
            tagName?: string;
            parser: any;
        }[] = [];

        const tags = Object.keys(components).reduce<Record<string, TagSpec>>((prev, tagName) => {
            const fields = componentAttributes(components[tagName]);

            return {
                ...prev,
                [tagName]: {
                    globalAttrs: false,
                    attrs: fields
                        .filter((attr) => attr.name !== CHILDREN_PROP)
                        .reduce((prevAttrs, attr) => {
                            if (tagName === STYLE_TAG) {
                                nestedAttrs.push({
                                    name: attr.name,
                                    tagName,
                                    parser: cssLanguage.parser,
                                });
                            }

                            const possibleValues =
                                attr.type === 'boolean' ? ['true', 'false'] : attr.possibleValues?.map(String);

                            return { ...prevAttrs, [attr.name]: possibleValues };
                        }, {}),
                    children: fields.some((attr) => attr.name === CHILDREN_PROP) ? undefined : [],
                },
            };
        }, {});

        return [tags, nestedAttrs];
    }, [components]);

    const mdxLanguage = useMemo(
        () =>
            html({
                selfClosingTags: true,
                extraTags,
                extraGlobalAttributes: { className: null },
                nestedAttributes,
            }),
        [extraTags, nestedAttributes],
    );

    const formatHandler = useCallback(() => {
        if (value && !isFixing && !disabled) {
            formatText(value).then(onEditorChange);
        }
    }, [onEditorChange, value, isFixing, disabled]);

    const initialVisualCursor = useRef<SourceCursor>();
    const visualCursorReader = useRef<() => SourceCursor | undefined>();
    const pendingCodeCursor = useRef<SourceCursor>();

    const rememberCodeCursor = () => {
        const view = ref.current?.view;

        if (view) {
            initialVisualCursor.current = {
                source: view.state.doc.toString(),
                position: view.state.selection.main.head,
            };
        }
    };

    const restoreCodeCursor = useCallback(() => {
        const cursor = pendingCodeCursor.current;
        const view = ref.current?.view;
        pendingCodeCursor.current = undefined;

        if (cursor && view && normalizeLineBreaks(cursor.source) === view.state.doc.toString()) {
            const anchor = normalizeLineBreaks(cursor.source.slice(0, cursor.position)).length;
            view.dispatch({ selection: { anchor }, scrollIntoView: true });
            view.focus();
        }
    }, []);

    useLayoutEffect(() => {
        if (!isVisual) restoreCodeCursor();
    }, [isVisual, restoreCodeCursor]);

    const toggleVisualMode = async () => {
        if (visualOpening.current) return;
        const nextMode = !isVisual;
        setVisualError(null);

        if (nextMode) rememberCodeCursor();
        else pendingCodeCursor.current = visualCursorReader.current?.();

        if (nextMode && value && !disabled) {
            const request = {};
            visualOpening.current = request;
            const code = ref.current?.view?.state.doc.toString();
            setIsOpeningVisual(true);

            let formatted = value;
            try {
                const { parseVisualMdx, stringifyVisualMdx } = await import(
                    '@paulislava/mdx-editor-frontend/visual-parser'
                );
                const tree = parseVisualMdx(value);
                const candidate = stringifyVisualMdx(tree);
                const ending = value.match(/[\r\n]*$/)?.[0] ?? '';
                const newline = value.includes('\r\n') ? '\r\n' : '\n';
                const result = normalizeLineBreaks(candidate).replace(/\n+$/, '').replace(/\n/g, newline) + ending;

                if (result !== value) {
                    const semanticTree = (node: typeof tree) =>
                        JSON.stringify(node, (key, part) => (key === 'position' || key === 'data' ? undefined : part));

                    if (semanticTree(tree) === semanticTree(parseVisualMdx(result))) formatted = result;
                }
            } catch {
                // Still try the original source in the visual editor.
            }

            if (visualOpening.current !== request) return;
            visualOpening.current = null;
            setIsOpeningVisual(false);
            rememberCodeCursor();

            if (
                formatted !== value &&
                latestSource.current === value &&
                ref.current?.view?.state.doc.toString() === code
            ) {
                onEditorChange(formatted);
            }
        }
        setVisualMode(nextMode);
        onVisualModeChange?.(nextMode);
    };

    const autoFixHandler = useCallback(async () => {
        if (adapter && !isFixing && !disabled) {
            const source = ref.current?.view?.state.doc.toString() ?? value ?? '';
            setShowFixDetails(false);
            const matchesReport = source === normalizeLineBreaks(value ?? '');

            const errors = await getMdxAutofixErrors(source, matchesReport ? renderErrors : []).catch(() => []);

            if (latestSource.current !== value || (ref.current?.view?.state.doc.toString() ?? value ?? '') !== source) {
                return;
            }

            if (await fixAll(errors)) setShowFixDetails(true);
        }
    }, [adapter, isFixing, disabled, fixAll, renderErrors, value]);

    const extensions = useMemo(
        () => [
            mdxLinter(adapter ? fixError : undefined),
            renderLinter,
            highlightChanges,
            changesDataField,
            changesHoverTooltip,
            mdxLanguage,
            htmlLanguage.data.of({
                autocomplete: completions,
                commentTokens: {
                    block: { open: '{/* <!--', close: '--> */}' },
                },
            }),
            keymap.of([
                {
                    key: 'Cmd-k',
                    run: startCompletion,
                },
                {
                    key: 'Ctrl-h',
                    mac: 'Cmd-h',
                    run: () => {
                        formatHandler();

                        return true;
                    },
                },
                {
                    key: 'Ctrl-j',
                    mac: 'Cmd-j',
                    run: (target) => {
                        return nextSnippetField(target);
                    },
                },
                {
                    key: 'Ctrl-Shift-f',
                    mac: 'Cmd-Shift-f',
                    run: () => {
                        autoFixHandler();

                        return true;
                    },
                },
            ]),
        ],
        [adapter, fixError, mdxLanguage, formatHandler, autoFixHandler, renderLinter],
    );

    const onOpenFragments = () => {
        if (isVisual) {
            pendingFragmentPosition.current = visualFragmentPosition.current?.();

            return;
        }

        const code = ref.current?.view;
        pendingFragmentPosition.current = code?.hasFocus ? code.state.selection.main.head : undefined;
    };

    const onChooseFragment = useCallback(
        async (fragment: Fragment, linked: boolean) => {
            if (isFixing || disabled) {
                return;
            }

            const reference = linked ? createFragmentReference(fragment.documentId) : undefined;
            const position = pendingFragmentPosition.current;

            if (isVisual) {
                if (reference) setFragmentInsertion({ id: fragment.documentId, position });

                return;
            }

            const view = ref.current?.view;

            if (!view) return;
            const original = view.state.doc;
            const cursor = Math.min(position ?? original.length, original.length);
            let at = cursor;
            let inserted = fragment.Content;

            if (reference) {
                const source = original.toString();
                try {
                    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
                    const target = parseVisualMdx(source).children?.find(
                        (node) => node.position?.start.offset <= cursor && node.position?.end.offset >= cursor,
                    );
                    at = target?.position?.end.offset ?? original.lineAt(cursor).to;
                } catch {
                    at = source.length;
                }

                if (ref.current?.view !== view || view.state.doc !== original) return;
                inserted = `${at > 0 ? '\n\n' : ''}${reference}${at < original.length ? '\n\n' : '\n'}`;
            }

            const transaction = view.state.update({
                changes: {
                    from: at,
                    insert: inserted,
                },
                selection: { anchor: at + inserted.length },
                scrollIntoView: true,
            });

            if (transaction) {
                view.dispatch(transaction);

                view.focus();
            }
        },
        [isFixing, disabled, isVisual],
    );

    const wrapSelection = useCallback(
        (prefix: string, suffix: string) => {
            if (!ref.current || isFixing || disabled) {
                return;
            }

            const { view } = ref.current;

            const firstSelectionPos = view.state.selection.main.from;
            const lastSelectionPos = view.state.selection.main.to;

            const isEmptySelection = firstSelectionPos === lastSelectionPos;

            const selectedText = view.state.sliceDoc(firstSelectionPos, lastSelectionPos);

            const newText = `${prefix}${selectedText}${suffix}`;

            const transaction = view.state.replaceSelection(newText);

            // const cursor = view.state.selection.main.head;

            if (transaction) {
                view.dispatch(transaction);
                view.dispatch({
                    selection: { anchor: lastSelectionPos + prefix.length + (isEmptySelection ? 0 : suffix.length) },
                });

                view.focus();
            }
        },
        [ref, isFixing, disabled],
    );

    const onClickBold = useCallback(() => wrapSelection('**', '**'), [wrapSelection]);

    const onClickItalic = useCallback(() => wrapSelection('*', '*'), [wrapSelection]);

    const onClickUnderline = useCallback(() => wrapSelection('<u>', '</u>'), [wrapSelection]);

    const onClickLink = useCallback(async () => {
        const view = ref.current?.view;

        if (!view || isFixing || disabled) return;
        const source = view.state.doc.toString();
        const { from, to } = view.state.selection.main;

        try {
            const edit = await createSourceLinkEdit(source, from, to);

            if (ref.current?.view !== view || view.state.doc.toString() !== source) return;
            setSourceLink({ source, edit });
        } catch (error) {
            if (error instanceof Error) setSourceLinkError(error.message);
        }
    }, [ref, isFixing, disabled]);

    const autoFixLabel = isFixing ? 'Исправление…' : 'Исправить';
    const { mac, windows, modifier, addComponent } = getKeyboardShortcuts();
    const hasComponents = !!components && Object.keys(components).length > 0;
    const autoFixIcon = isFixing ? <S.ActionSpinner aria-hidden="true" /> : <ActionIcon name="fix" />;
    const fullscreenLabel = fullscreen ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим';
    const errorsDialog = {
        errors: diagnosticsCurrent
            ? displayedErrors
            : displayedErrors.map((error) => ({ ...error, line: undefined, column: undefined })),
        canFix: diagnosticsCurrent && hasMdxErrors && !!adapter && !isFixing && !disabled,
        fixIcon: <ActionIcon name="fix" />,
        onFix: (error: (typeof displayedErrors)[number]) => {
            const source = ref.current?.view?.state.doc.toString() ?? normalizeLineBreaks(value ?? '');

            if (
                !diagnosticsCurrent ||
                latestSource.current !== value ||
                source !== normalizeLineBreaks(value ?? '') ||
                !displayedErrors.includes(error)
            ) {
                return;
            }
            setErrorsOpen(false);
            fixError(error);
        },
        onFixAll: () => {
            setErrorsOpen(false);
            autoFixHandler();
        },
        onClose: () => setErrorsOpen(false),
    };

    return (
        <S.Container $fullscreen={fullscreen} data-mdx-fullscreen={fullscreen ? '' : undefined}>
            {!fullscreen && label && <S.Label htmlFor={name}>{label}</S.Label>}
            <S.Buttons $aligned={visualModeEnabled} $flush={isVisual} data-mdx-toolbar="">
                <S.ButtonsGroup>
                    {visualModeEnabled && (
                        <ActionTooltip text="Визуальный режим">
                            <S.ModeToggle
                                type="button"
                                aria-label="Визуальный режим"
                                aria-pressed={isVisual}
                                title="Визуальный режим"
                                disabled={isFixing || isOpeningVisual}
                                aria-busy={isOpeningVisual}
                                onClick={toggleVisualMode}
                            >
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                    <rect
                                        x="3"
                                        y="4"
                                        width="18"
                                        height="16"
                                        rx="2"
                                        stroke="currentColor"
                                        strokeWidth="1.75"
                                    />
                                    <path
                                        d="M3 8.5h18M6.5 12h5m-2.5 0v4.5m5-4h3.5m-3.5 3h3.5"
                                        stroke="currentColor"
                                        strokeWidth="1.5"
                                        strokeLinecap="round"
                                    />
                                </svg>
                            </S.ModeToggle>
                        </ActionTooltip>
                    )}
                    {!isVisual && (
                        <>
                            <ActionTooltip text="Жирный">
                                <S.ActionButton
                                    as="button"
                                    type="button"
                                    aria-label="Жирный"
                                    title="Жирный"
                                    onClick={onClickBold}
                                    disabled={isFixing || !!disabled}
                                    $disabled={isFixing || !!disabled}
                                >
                                    <svg
                                        xmlns="http://www.w3.org/2000/svg"
                                        viewBox="0 0 32 32"
                                        width="16"
                                        height="16"
                                        fill="currentColor"
                                        aria-hidden="true"
                                        focusable="false"
                                    >
                                        <path d="M22.135 14.308A6.001 6.001 0 0 0 17.5 4.5H9A1.5 1.5 0 0 0 7.5 6v19A1.5 1.5 0 0 0 9 26.5h10a6.5 6.5 0 0 0 3.135-12.192M10.5 7.5h7a3 3 0 0 1 0 6h-7zm8.5 16h-8.5v-7H19a3.5 3.5 0 1 1 0 7" />
                                    </svg>
                                </S.ActionButton>
                            </ActionTooltip>
                            <ActionTooltip text="Курсив">
                                <S.ActionButton
                                    as="button"
                                    type="button"
                                    aria-label="Курсив"
                                    title="Курсив"
                                    onClick={onClickItalic}
                                    disabled={isFixing || !!disabled}
                                    $disabled={isFixing || !!disabled}
                                >
                                    <svg
                                        xmlns="http://www.w3.org/2000/svg"
                                        viewBox="0 0 32 32"
                                        width="16"
                                        height="16"
                                        fill="currentColor"
                                        aria-hidden="true"
                                        focusable="false"
                                    >
                                        <path d="M25.5 7A1.5 1.5 0 0 1 24 8.5h-3.919l-5 15H18a1.5 1.5 0 1 1 0 3H8a1.5 1.5 0 1 1 0-3h3.919l5-15H14a1.5 1.5 0 0 1 0-3h10A1.5 1.5 0 0 1 25.5 7" />
                                    </svg>
                                </S.ActionButton>
                            </ActionTooltip>
                            <ActionTooltip text="Подчёркивание">
                                <S.ActionButton
                                    as="button"
                                    type="button"
                                    aria-label="Подчёркивание"
                                    title="Подчёркивание"
                                    onClick={onClickUnderline}
                                    disabled={isFixing || !!disabled}
                                    $disabled={isFixing || !!disabled}
                                >
                                    <svg
                                        xmlns="http://www.w3.org/2000/svg"
                                        viewBox="0 0 32 32"
                                        width="16"
                                        height="16"
                                        fill="currentColor"
                                        aria-hidden="true"
                                        focusable="false"
                                    >
                                        <path d="M25.5 28a1.5 1.5 0 0 1-1.5 1.5H8a1.5 1.5 0 1 1 0-3h16a1.5 1.5 0 0 1 1.5 1.5M16 24.5a8.51 8.51 0 0 0 8.5-8.5V7a1.5 1.5 0 1 0-3 0v9a5.5 5.5 0 0 1-11 0V7a1.5 1.5 0 1 0-3 0v9a8.51 8.51 0 0 0 8.5 8.5" />
                                    </svg>
                                </S.ActionButton>
                            </ActionTooltip>
                            <ActionTooltip text="Ссылка">
                                <S.ActionButton
                                    as="button"
                                    type="button"
                                    aria-label="Ссылка"
                                    title="Ссылка"
                                    onClick={onClickLink}
                                    disabled={isFixing || !!disabled}
                                    $disabled={isFixing || !!disabled}
                                >
                                    <svg
                                        xmlns="http://www.w3.org/2000/svg"
                                        viewBox="0 0 32 32"
                                        width="16"
                                        height="16"
                                        fill="currentColor"
                                        aria-hidden="true"
                                        focusable="false"
                                    >
                                        <path d="M17.046 23.441a1.5 1.5 0 0 1 0 2.125l-.742.743a7.502 7.502 0 1 1-10.61-10.61l3.015-3.014A7.5 7.5 0 0 1 19 12.375a1.506 1.506 0 0 1-2 2.25 4.5 4.5 0 0 0-6.171.184l-3.013 3.01a4.5 4.5 0 0 0 6.365 6.365l.743-.743a1.5 1.5 0 0 1 2.122 0m9.26-17.75a7.51 7.51 0 0 0-10.61 0l-.742.743a1.503 1.503 0 1 0 2.125 2.125l.742-.743a4.5 4.5 0 0 1 6.365 6.365l-3.014 3.015a4.5 4.5 0 0 1-6.172.179 1.506 1.506 0 1 0-2 2.25 7.5 7.5 0 0 0 10.288-.304l3.014-3.014a7.51 7.51 0 0 0 .004-10.613z" />
                                    </svg>
                                </S.ActionButton>
                            </ActionTooltip>
                        </>
                    )}
                </S.ButtonsGroup>
                <S.ButtonsGroup
                    $end={visualModeEnabled}
                    data-mdx-toolbar-actions=""
                    role={visualModeEnabled ? 'group' : undefined}
                    aria-label={visualModeEnabled ? 'Действия с MDX' : undefined}
                >
                    {displayedErrors.length > 0 && (
                        <ActionTooltip text={`${diagnosticsLabel} (${displayedErrors.length})`}>
                            <S.ErrorsButton
                                as="button"
                                type="button"
                                aria-label={diagnosticsLabel}
                                $warningOnly={!hasMdxErrors}
                                aria-haspopup="dialog"
                                aria-expanded={errorsOpen}
                                onClick={() => setErrorsOpen(true)}
                                $compact
                            >
                                <ActionIcon name="error" />
                                <S.ErrorsCount
                                    key={diagnostics?.countAnimation}
                                    $animate={Boolean(diagnostics?.countAnimation)}
                                    aria-hidden="true"
                                >
                                    {displayedErrors.length}
                                </S.ErrorsCount>
                            </S.ErrorsButton>
                        </ActionTooltip>
                    )}
                    {adapter && (
                        <ActionTooltip text={`Исправить MDX · ${modifier}+Shift+F`}>
                            <S.BigActionButton
                                as="button"
                                type="button"
                                aria-label={visualModeEnabled ? autoFixLabel : undefined}
                                title={visualModeEnabled ? 'Исправить MDX' : undefined}
                                aria-busy={isFixing}
                                disabled={isFixing || !!disabled}
                                onClick={autoFixHandler}
                                $hasErrors={hasMdxErrors}
                                $loading={isFixing}
                                $disabled={isFixing || !!disabled}
                                $compact={visualModeEnabled}
                            >
                                {visualModeEnabled ? autoFixIcon : autoFixLabel}
                            </S.BigActionButton>
                        </ActionTooltip>
                    )}
                    <ActionTooltip text={isVisual ? 'Форматировать MDX' : `Форматировать MDX · ${modifier}+H`}>
                        <S.BigActionButton
                            as="button"
                            type="button"
                            aria-label={visualModeEnabled ? 'Форматировать' : undefined}
                            title={visualModeEnabled ? 'Форматировать MDX' : undefined}
                            onClick={formatHandler}
                            disabled={isFixing || !!disabled}
                            $disabled={isFixing || !!disabled}
                            $compact={visualModeEnabled}
                        >
                            {visualModeEnabled ? <ActionIcon name="format" /> : 'Форматировать'}
                        </S.BigActionButton>
                    </ActionTooltip>
                    <FragmentsPopupButton
                        onOpen={onOpenFragments}
                        onChooseFragment={onChooseFragment}
                        fragments={visibleFragments}
                        allowCopy={!isVisual}
                        disabled={isFixing || !!disabled}
                    />
                    <PreviewPopupButton
                        keys={keys}
                        previewUrl={previewUrl}
                        value={expansion?.source ?? value}
                        iframeRef={previewRef}
                        compact={visualModeEnabled}
                    />
                    <ActionTooltip text={fullscreenLabel}>
                        <S.BigActionButton
                            as="button"
                            type="button"
                            aria-label={fullscreenLabel}
                            aria-pressed={fullscreen}
                            onClick={toggleFullscreen}
                            $compact
                        >
                            <ActionIcon name={fullscreen ? 'exitFullscreen' : 'fullscreen'} />
                        </S.BigActionButton>
                    </ActionTooltip>
                </S.ButtonsGroup>
                {toolbarActions && <S.ToolbarService data-mdx-toolbar-service="">{toolbarActions}</S.ToolbarService>}
            </S.Buttons>

            {errorsOpen &&
                (renderErrorsDialog ? (
                    renderErrorsDialog(errorsDialog)
                ) : (
                    <EditorDialog title="Ошибки MDX" onClose={errorsDialog.onClose}>
                        {errorsDialog.errors.length ? (
                            <ol>
                                {errorsDialog.errors.map((error) => (
                                    <li key={JSON.stringify(error)}>
                                        {error.line && `Строка ${error.line}. `}
                                        {error.message}
                                        {errorsDialog.canFix && (
                                            <button
                                                type="button"
                                                aria-label="Исправить"
                                                onClick={() => errorsDialog.onFix(error)}
                                            >
                                                {errorsDialog.fixIcon}
                                            </button>
                                        )}
                                    </li>
                                ))}
                            </ol>
                        ) : (
                            <p>Ошибок нет</p>
                        )}
                        {errorsDialog.canFix && (
                            <button type="button" disabled={!displayedErrors.length} onClick={errorsDialog.onFixAll}>
                                Исправить все
                            </button>
                        )}
                        <button type="button" onClick={errorsDialog.onClose}>
                            Закрыть
                        </button>
                    </EditorDialog>
                ))}

            {sourceLink && (
                <LinkDialog
                    initial={sourceLink.edit.initial}
                    controls={attributeControls}
                    onClose={() => {
                        setSourceLink(undefined);
                        ref.current?.view?.focus();
                    }}
                    onApply={(attributes) => {
                        const view = ref.current?.view;

                        if (!view || disabled || isFixing || view.state.doc.toString() !== sourceLink.source) {
                            throw new Error('Исходный MDX изменился. Откройте ссылку заново.');
                        }
                        const { from, to, replacement } = sourceLink.edit;
                        view.dispatch({ changes: { from, to, insert: replacement(attributes) } });
                        setSourceLink(undefined);
                        view.focus();
                    }}
                />
            )}
            {sourceLinkError && (
                <EditorErrorDialog
                    title="Не удалось открыть ссылку"
                    message={sourceLinkError}
                    onClose={() => setSourceLinkError(undefined)}
                />
            )}
            {autoFixError && renderAutoFixError?.(autoFixError, dismissError)}
            {autoFixError && !renderAutoFixError && (
                <EditorErrorDialog title="Не удалось автоисправить MDX" message={autoFixError} onClose={dismissError} />
            )}
            {!autoFixError && visualError && (
                <EditorErrorDialog
                    title="Не удалось открыть визуальный режим"
                    message={visualError}
                    onClose={() => setVisualError(null)}
                />
            )}
            <S.EditorContainer data-mdx-editor-body="">
                <div hidden={isVisual}>
                    <S.CodeMirror
                        data-mdx-source-surface=""
                        ref={ref}
                        onChange={onSourceChange}
                        value={sourceValue}
                        readOnly={(disabled ?? false) || isFixing || isVisual}
                        extensions={extensions}
                    />
                </div>
                {isVisual && (
                    <div
                        onKeyDown={(event) => {
                            if (
                                adapter &&
                                event.shiftKey &&
                                (event.ctrlKey || event.metaKey) &&
                                event.key.toLowerCase() === 'f'
                            ) {
                                event.preventDefault();
                                autoFixHandler();
                            }
                        }}
                    >
                        {showFixDetails && (
                            <button type="button" onClick={toggleVisualMode}>
                                Посмотреть правки в коде
                            </button>
                        )}
                        <VisualEditor
                            name={name}
                            labelId={visualLabelId}
                            initialCursor={initialVisualCursor.current}
                            cursorReader={visualCursorReader}
                            fragmentPositionReader={visualFragmentPosition}
                            value={value ?? ''}
                            onChange={(source) => {
                                setShowFixDetails(false);
                                onEditorChange(source);
                            }}
                            readOnly={!!disabled || isFixing}
                            onImportError={handleVisualError}
                            validateAttributeCandidate={validateAttributeCandidate}
                            onApplyAttributeSource={(source) => {
                                setVisualMode(false);
                                onEditorChange(source);
                            }}
                            attributeControls={attributeControls}
                            renderHeadingSelect={renderHeadingSelect}
                            attributeLanguage={mdxLanguage}
                            components={components}
                            componentsLoading={componentsLoading}
                            fragments={fragments}
                            renderFragmentAction={renderFragmentAction}
                            fragmentInsertion={fragmentInsertion}
                            onFragmentHandled={fragmentHandled}
                            renderErrors={retainedReport?.errors}
                            renderErrorsCurrent={isRenderReportCurrent}
                        />
                    </div>
                )}
                {isFixing && (
                    <S.Loader>
                        <S.Spinner />
                    </S.Loader>
                )}
            </S.EditorContainer>
            <S.KeysText>
                <S.KeysLabel>Сочетания клавиш</S.KeysLabel>
                {isVisual ? (
                    <>
                        <div>
                            {modifier}+B, {modifier}+U — жирный и подчёркивание
                        </div>
                        <div>{modifier}+K — добавить или изменить ссылку</div>
                        <div>E — вставить выделенный текст как код</div>
                        <div>{mac ? 'Option' : 'Alt'}+Enter — открыть атрибуты компонента под курсором</div>
                        {hasComponents && <div>{addComponent} — добавить компонент</div>}
                        {(!hasComponents || mac || windows) && <div>{modifier}+I — курсив</div>}
                        <div>
                            {modifier}+Z, {modifier}+Shift+Z — отменить и повторить
                        </div>
                    </>
                ) : (
                    <>
                        <div>{mac ? 'Cmd+K' : 'Ctrl+Space'} — автодополнение тегов и атрибутов</div>
                        <div>{modifier}+H — форматировать содержимое</div>
                        <div>{modifier}+J — перейти к следующему полю фрагмента</div>
                    </>
                )}
                {adapter && <div>{modifier}+Shift+F — автоисправление через GigaChat</div>}
            </S.KeysText>
        </S.Container>
    );
};

EditorInner.propTypes = {
    onChange: PropTypes.func.isRequired,
    name: PropTypes.string.isRequired,
    value: PropTypes.string,
    disabled: PropTypes.bool,
};

export const Editor = memo(EditorInner);
