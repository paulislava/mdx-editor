import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/react';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, TextSelection, type EditorState } from '@tiptap/pm/state';
import {
    Fragment as ProseMirrorFragment,
    Slice,
    type Node as ProseMirrorNode,
    type ResolvedPos,
} from '@tiptap/pm/model';
import type { Extension } from '@codemirror/state';
import { ReplaceStep } from '@tiptap/pm/transform';

import { ActionTooltip } from '../Editor/ActionTooltip';
import { ActionIcon } from '../Editor/ActionIcon';
import type { EditorProps, Fragment, MdxComponents, MdxRenderError } from '../Editor/Editor.types';
import { CHILDREN_PROP } from '../../constants';
import { componentAttributes, componentDescription } from '../../utils/componentManifest';
import { EditorErrorDialog } from '../Editor/EditorErrorDialog';

import { createVisualSession } from './model';
import { visualExtensions } from './extensions';
import { createAttributeDraft, type AttributeDraft } from './attributeSource';
import { VisualAttributesEditor } from './VisualAttributesEditor';
import { ComponentPicker } from './ComponentPicker';
import {
    resolveVisualDiagnosticTargets,
    revealVisualDiagnostic,
    setVisualDiagnostics,
    visualDiagnosticsExtension,
} from './diagnostics';
import * as S from './VisualEditor.styled';

type Session = Awaited<ReturnType<typeof createVisualSession>>;

type Props = {
    name: string;
    labelId?: string;
    value: string;
    readOnly: boolean;
    onChange(source: string): void;
    onImportError(message: string): void;
    onAttributeApplied?(before: string, after: string): void;
    renderHeadingSelect?: EditorProps['renderHeadingSelect'];
    attributeControls?: EditorProps['attributeControls'];
    attributeLanguage?: Extension;
    components?: MdxComponents | null;
    fragments?: Fragment[];
    fragmentInsertion?: { id: string };
    onFragmentHandled?(): void;
    renderErrors: MdxRenderError[];
};
const extensions = [...visualExtensions, visualDiagnosticsExtension];

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
const headings: HeadingLevel[] = [1, 2, 3, 4, 5, 6];
const headingOptions = [
    { value: 0, label: 'Абзац' },
    ...headings.map((value) => ({ value, label: `Заголовок ${value}` })),
];

function includesMdxContent({ selection, doc }: EditorState, entireBlock: boolean) {
    const blockRange = entireBlock ? selection.$from.blockRange(selection.$to) : null;
    const start = blockRange?.start ?? selection.from;
    const end = blockRange?.end ?? selection.to;
    let found = false;

    if (start < end) {
        doc.nodesBetween(start, end, (node, position) => {
            if (node.isText || found) return false;

            if (node.isAtom || (node.type.name.startsWith('mdx') && position >= start)) found = true;

            return !found;
        });
    }

    return found;
}

function selectedCode({ doc, selection }: EditorState) {
    if (!(selection instanceof TextSelection) || selection.empty) return '';
    let containsCard = false;
    doc.nodesBetween(selection.from, selection.to, (node) => {
        if (node.isAtom && !node.isText && node.type.name !== 'hardBreak') containsCard = true;

        return !containsCard;
    });

    return containsCard
        ? ''
        : doc.textBetween(selection.from, selection.to, '\n\n', (node) => (node.type.name === 'hardBreak' ? '\n' : ''));
}

function isAllowedLink(value: string) {
    const hasControl = Array.from(value).some((char) => {
        const code = char.charCodeAt(0);

        return code < 32 || code === 127;
    });

    if (!value || /[\s\\]/.test(value) || hasControl) return false;

    const protocol = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1].toLowerCase();

    return !protocol || ['http', 'https', 'mailto', 'tel'].includes(protocol);
}

function componentOpening(node: ProseMirrorNode) {
    if (node.type.name === 'mdxComponent' || node.type.name === 'mdxInlineComponent') {
        return node.attrs.opening as string;
    }

    if (node.type.name === 'mdxBlock' || node.type.name === 'mdxInline') {
        const raw = node.attrs.raw as string | undefined;

        if (raw && /^<[A-Za-z][\w.:-]*(?:\s|\/?>)/.test(raw) && /\/\s*>$/.test(raw)) return raw;
    }

    return undefined;
}

function adjacentComponent(cursor: ResolvedPos, backward: boolean): number | undefined {
    const node = backward ? cursor.nodeBefore : cursor.nodeAfter;

    if (node) return componentOpening(node) ? cursor.pos - (backward ? node.nodeSize : 0) : undefined;

    if (!cursor.depth || componentOpening(cursor.parent)) return undefined;

    return adjacentComponent(cursor.doc.resolve(backward ? cursor.before() : cursor.after()), backward);
}

function removeCardLabel({ selection }: EditorState) {
    if (!(selection instanceof NodeSelection)) return undefined;
    const { node } = selection;

    if (node.type.name === 'mdxFragment') return 'Удалить фрагмент';

    if (['Комментарий MDX', 'Комментарий HTML'].includes(node.attrs.label)) return 'Удалить комментарий';

    return undefined;
}

function selectVisualNode(editor: TiptapEditor, dom: Element): boolean {
    const at = editor.view.posAtDOM(dom, 0);
    const position = [at, at - 1].find((pos) => pos >= 0 && editor.view.nodeDOM(pos) === dom);

    if (position === undefined) return false;
    editor.view.dispatch(
        editor.state.tr
            .setSelection(NodeSelection.create(editor.state.doc, position))
            .setMeta('skipTrailingNode', true)
            .setMeta('addToHistory', false),
    );

    return true;
}

function selectedComponent({ selection }: EditorState) {
    let node = selection instanceof NodeSelection ? selection.node : undefined;
    let position = selection.from;
    let opening = node && componentOpening(node);
    for (let { depth } = selection.$from; !opening && depth > 0; depth -= 1) {
        node = selection.$from.node(depth);
        position = selection.$from.before(depth);
        opening = componentOpening(node);
    }
    const sourceId = node?.attrs.sourceId;

    if (!opening || typeof sourceId !== 'number') return undefined;

    return { node, opening, position, sourceId };
}

function VisualToolbar({
    editor,
    readOnly,
    renderHeadingSelect,
    openAttributes,
    insertCode,
    hasComponents,
    pickerOpen,
    openPicker,
}: {
    editor: TiptapEditor;
    readOnly: boolean;
    renderHeadingSelect?: EditorProps['renderHeadingSelect'];
    openAttributes(): void;
    insertCode(): void;
    hasComponents: boolean;
    pickerOpen: boolean;
    openPicker(): void;
}) {
    const [link, setLink] = useState<string | null>(null);
    const [linkError, setLinkError] = useState(false);
    const focusLinkInput = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
    const state = useEditorState({
        editor,
        selector: ({ editor: current }) => ({
            heading: headings.find((level) => current.isActive('heading', { level })) ?? 0,
            bold: current.isActive('bold'),
            italic: current.isActive('italic'),
            underline: current.isActive('underline'),
            strike: current.isActive('strike'),
            link: current.isActive('link'),
            jsxLink:
                current.isActive('mdxInlineComponent', { name: 'a' }) ||
                current.isActive('mdxComponent', { name: 'a' }),
            bulletList: current.isActive('bulletList'),
            orderedList: current.isActive('orderedList'),
            blockquote: current.isActive('blockquote'),
            code: current.isActive('code'),
            codeBlock: current.isActive('codeBlock'),
            canInsertCode: Boolean(selectedCode(current.state).trim()),
            hasComponent: Boolean(selectedComponent(current.state)),
            removeCardLabel: removeCardLabel(current.state),
            protectedInline: includesMdxContent(current.state, false),
            protectedBlock: includesMdxContent(current.state, true),
            undo: current.can().undo(),
            redo: current.can().redo(),
        }),
    });

    const startLink = useCallback(() => {
        setLink(editor.getAttributes('link').href || '');
        setLinkError(false);
    }, [editor]);

    const applyLink = () => {
        if (readOnly || state.jsxLink) return;
        const href = link?.trim() ?? '';

        if (!isAllowedLink(href) || (editor.state.selection.empty && !state.link)) {
            setLinkError(true);

            return;
        }
        const selection = editor.chain().focus().extendMarkRange('link');
        selection.setLink({ href }).run();
        setLink(null);
    };

    useEffect(() => {
        const content = editor.view.dom;
        const handleKey = (event: KeyboardEvent) => {
            if (!readOnly && !state.jsxLink && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                startLink();
            }
        };

        content.addEventListener('keydown', handleKey);

        return () => content.removeEventListener('keydown', handleKey);
    }, [editor, readOnly, startLink, state.jsxLink]);

    const setHeading = (value: number) => {
        if (readOnly) return;
        const level = headings.find((heading) => heading === value);

        if (level) editor.chain().focus().setHeading({ level }).run();
        else if (value === 0) editor.chain().focus().setParagraph().run();
    };

    const toggle = (
        icon: Parameters<typeof ActionIcon>[0]['name'],
        title: string,
        pressed: boolean,
        action: () => void,
        blocked = false,
    ) => (
        <ActionTooltip
            text={`${title}${
                (
                    {
                        bold: ' · Ctrl/⌘+B',
                        italic: ' · Ctrl/⌘+I',
                        underline: ' · Ctrl/⌘+U',
                        link: ' · Ctrl/⌘+K',
                    } as Record<string, string>
                )[icon] || ''
            }`}
        >
            <button
                type="button"
                aria-label={title}
                title={title}
                aria-pressed={pressed}
                disabled={readOnly || blocked}
                onMouseDown={(event) => event.preventDefault()}
                onClick={action}
            >
                <ActionIcon name={icon} />
            </button>
        </ActionTooltip>
    );

    return (
        <>
            <S.Toolbar role="group" aria-label="Форматирование MDX">
                <ActionTooltip text="Отменить · Ctrl/⌘+Z">
                    <button
                        aria-label="Отменить"
                        title="Отменить"
                        type="button"
                        disabled={readOnly || !state.undo}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => editor.chain().focus().undo().run()}
                    >
                        <ActionIcon name="undo" />
                    </button>
                </ActionTooltip>
                <ActionTooltip text="Повторить · Ctrl/⌘+Shift+Z">
                    <button
                        aria-label="Повторить"
                        title="Повторить"
                        type="button"
                        disabled={readOnly || !state.redo}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => editor.chain().focus().redo().run()}
                    >
                        <ActionIcon name="redo" />
                    </button>
                </ActionTooltip>
                {renderHeadingSelect ? (
                    renderHeadingSelect({
                        value: state.heading,
                        options: headingOptions,
                        disabled: readOnly,
                        onChange: setHeading,
                    })
                ) : (
                    <select
                        aria-label="Стиль текста"
                        value={state.heading}
                        disabled={readOnly}
                        onChange={(event) => setHeading(Number(event.currentTarget.value))}
                    >
                        {headingOptions.map(({ value, label }) => (
                            <option key={value} value={value}>
                                {state.heading === value ? '✓ ' : ''}
                                {label}
                            </option>
                        ))}
                    </select>
                )}
                {toggle('bold', 'Жирный', state.bold, () => editor.chain().focus().toggleBold().run())}
                {toggle('italic', 'Курсив', state.italic, () => editor.chain().focus().toggleItalic().run())}
                {toggle('underline', 'Подчёркивание', state.underline, () =>
                    editor.chain().focus().toggleUnderline().run(),
                )}
                {toggle('strike', 'Зачёркивание', state.strike, () => editor.chain().focus().toggleStrike().run())}
                {state.jsxLink ? (
                    <ActionTooltip text="Адрес ссылки в JSX редактируется в режиме кода">
                        <button
                            type="button"
                            aria-label="Ссылка"
                            disabled
                            title="Адрес ссылки в JSX редактируется в режиме кода"
                        >
                            <ActionIcon name="link" />
                        </button>
                    </ActionTooltip>
                ) : (
                    toggle('link', 'Ссылка', state.link || link !== null, startLink)
                )}
                {toggle('bullets', 'Маркированный список', state.bulletList, () =>
                    editor.chain().focus().toggleBulletList().run(),
                )}
                {toggle('ordered', 'Нумерованный список', state.orderedList, () =>
                    editor.chain().focus().toggleOrderedList().run(),
                )}
                {toggle('quote', 'Цитата', state.blockquote, () => editor.chain().focus().toggleBlockquote().run())}
                {hasComponents && (
                    <ActionTooltip text="Вставить компонент · Ctrl+Space">
                        <button
                            type="button"
                            aria-label="Вставить компонент"
                            aria-expanded={pickerOpen}
                            disabled={readOnly}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={openPicker}
                        >
                            <ActionIcon name="component" />
                        </button>
                    </ActionTooltip>
                )}
                <ActionTooltip text="Атрибуты компонента">
                    <button
                        type="button"
                        aria-label="Атрибуты компонента"
                        title="Атрибуты компонента"
                        disabled={readOnly || !state.hasComponent}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={openAttributes}
                    >
                        <ActionIcon name="attributes" />
                    </button>
                </ActionTooltip>
                {state.removeCardLabel && (
                    <ActionTooltip text={state.removeCardLabel}>
                        <button
                            type="button"
                            aria-label={state.removeCardLabel}
                            disabled={readOnly}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => editor.chain().focus().deleteSelection().run()}
                        >
                            <ActionIcon name="remove" />
                        </button>
                    </ActionTooltip>
                )}
                {toggle(
                    'code',
                    'Строчный код',
                    state.code,
                    () => editor.chain().focus().toggleCode().run(),
                    state.protectedInline,
                )}
                {toggle(
                    'codeBlock',
                    'Блок кода',
                    state.codeBlock,
                    () => editor.chain().focus().toggleCodeBlock().run(),
                    state.protectedBlock,
                )}
                <ActionTooltip text="Вставить как код">
                    <button
                        type="button"
                        aria-label="Вставить как код"
                        disabled={readOnly || !state.canInsertCode}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={insertCode}
                    >
                        <ActionIcon name="insertCode" />
                    </button>
                </ActionTooltip>
                <ActionTooltip text="Очистить формат">
                    <button
                        aria-label="Очистить формат"
                        title="Очистить формат"
                        type="button"
                        disabled={readOnly}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                            const chain = editor.chain().focus().unsetAllMarks();

                            if (state.heading || state.codeBlock) chain.setParagraph();
                            chain.run();
                        }}
                    >
                        <ActionIcon name="clear" />
                    </button>
                </ActionTooltip>
            </S.Toolbar>
            {link !== null && !readOnly && (
                <S.LinkControls role="group" aria-label="Редактирование ссылки">
                    <input
                        ref={focusLinkInput}
                        aria-label="Адрес ссылки"
                        value={link}
                        onChange={(event) => {
                            setLink(event.target.value);
                            setLinkError(false);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                applyLink();
                            }

                            if (event.key === 'Escape') {
                                event.preventDefault();
                                setLink(null);
                                editor.commands.focus();
                            }
                        }}
                    />
                    <ActionTooltip text="Применить">
                        <button
                            aria-label="Применить"
                            title="Применить"
                            type="button"
                            disabled={readOnly}
                            onClick={applyLink}
                        >
                            <ActionIcon name="check" />
                        </button>
                    </ActionTooltip>
                    {state.link && (
                        <ActionTooltip text="Удалить ссылку">
                            <button
                                aria-label="Удалить ссылку"
                                title="Удалить ссылку"
                                type="button"
                                disabled={readOnly}
                                onClick={() => {
                                    const selection = editor.chain().focus().extendMarkRange('link');
                                    selection.unsetLink().run();
                                    setLink(null);
                                }}
                            >
                                <ActionIcon name="unlink" />
                            </button>
                        </ActionTooltip>
                    )}
                    <ActionTooltip text="Закрыть">
                        <button
                            aria-label="Закрыть"
                            title="Закрыть"
                            type="button"
                            onClick={() => {
                                setLink(null);
                                editor.commands.focus();
                            }}
                        >
                            <ActionIcon name="close" />
                        </button>
                    </ActionTooltip>
                    {linkError && <span role="alert">Выделите текст и укажите допустимый адрес ссылки.</span>}
                </S.LinkControls>
            )}
        </>
    );
}

function VisualDocument({
    name,
    labelId,
    session,
    readOnly,
    renderHeadingSelect,
    attributeControls,
    attributeLanguage,
    components,
    sourceValue,
    renderErrors,
    fragmentInsertion,
    onFragmentHandled,
    onChange,
    onAttributeApplied,
}: {
    name: string;
    labelId?: string;
    session: Session;
    readOnly: boolean;
    renderHeadingSelect?: EditorProps['renderHeadingSelect'];
    attributeControls?: EditorProps['attributeControls'];
    attributeLanguage?: Extension;
    components?: MdxComponents | null;
    sourceValue: string;
    renderErrors: MdxRenderError[];
    fragmentInsertion?: { id: string };
    onFragmentHandled?(): void;
    onChange(source: string): void;
    onAttributeApplied: Props['onAttributeApplied'];
}) {
    const [error, setError] = useState<string | null>(null);
    const [pickerOpen, setPickerOpen] = useState(false);
    const componentNames = useMemo(
        () =>
            Object.keys(components ?? {})
                .filter((componentName) => /^[A-Z][\w:-]*(?:\.[A-Za-z_$][\w$]*)*$/.test(componentName))
                .sort((a, b) => a.localeCompare(b)),
        [components],
    );
    const componentLabels = useMemo(
        () =>
            Object.fromEntries(componentNames.map((name) => [name, componentDescription(components?.[name]) ?? name])),
        [componentNames, components],
    );
    const [attributeEdit, setAttributeEdit] = useState<{
        source: string;
        draft: AttributeDraft;
        position: number;
        sourceId: number;
    }>();
    const lastContent = useRef<JSONContent>(session.content);
    const handledFragment = useRef<typeof fragmentInsertion>();
    const editor = useEditor(
        {
            extensions,
            content: session.content,
            immediatelyRender: false,
            editable: !readOnly,
            editorProps: {
                attributes: {
                    id: name,
                    'data-mdx-visual-content': '',
                    role: 'textbox',
                    'aria-multiline': 'true',
                    ...(labelId ? { 'aria-labelledby': labelId } : { 'aria-label': 'Содержимое MDX' }),
                },
                handleDOMEvents: {
                    cut: (view, event) => {
                        if (!includesMdxContent(view.state, false)) return false;
                        event.preventDefault();
                        setError('Вырезать компоненты и выражения MDX можно в режиме кода.');

                        return true;
                    },
                },
                handleKeyDown: (view, event) => {
                    if (
                        !view.editable ||
                        event.isComposing ||
                        event.altKey ||
                        event.ctrlKey ||
                        event.metaKey ||
                        event.shiftKey ||
                        !['Backspace', 'Delete'].includes(event.key)
                    ) {
                        return false;
                    }
                    const { selection, doc } = view.state;
                    const transaction = view.state.tr;

                    if (selection instanceof NodeSelection && componentOpening(selection.node)) {
                        if (event.repeat) return true;
                        const id = selection.node.attrs.sourceId;

                        if (typeof id !== 'number') return false;
                        transaction.deleteSelection();
                        try {
                            session.acceptComponentRemoval(id, transaction.doc.toJSON());
                            view.dispatch(closeHistory(transaction));
                        } catch {
                            setError('Эту правку нельзя сохранить в визуальном режиме. Повторите её в режиме кода.');
                        }

                        return true;
                    }

                    if (!selection.empty) return false;
                    const position = adjacentComponent(selection.$head, event.key === 'Backspace');

                    if (position === undefined) return false;
                    view.dispatch(
                        transaction
                            .setSelection(NodeSelection.create(doc, position))
                            .setMeta('skipTrailingNode', true)
                            .setMeta('addToHistory', false),
                    );

                    return true;
                },
                handlePaste: (_view, event) => {
                    const html = event.clipboardData?.getData('text/html');

                    if (!html) return false;
                    const clipboard = new DOMParser().parseFromString(html, 'text/html');

                    if (
                        !clipboard.querySelector(
                            '[data-mdx-component], [data-mdx-opaque], [data-mdx-annotation], [data-mdx-fragment]',
                        )
                    ) {
                        return false;
                    }
                    event.preventDefault();
                    setError('Вставлять компоненты и выражения MDX можно в режиме кода.');

                    return true;
                },
            },
            onUpdate: ({ editor: current }) => {
                const content = current.getJSON();
                try {
                    const source = session.serialize(content);
                    lastContent.current = content;
                    onChange(source);
                    setError(null);
                } catch {
                    current.commands.setContent(lastContent.current, { emitUpdate: false });
                    setError('Эту правку нельзя сохранить в визуальном режиме. Повторите её в режиме кода.');
                }
            },
        },
        [session],
    );

    useEffect(() => {
        editor?.setEditable(!readOnly && !attributeEdit, false);
    }, [editor, readOnly, attributeEdit]);

    useEffect(() => {
        if (!editor || !componentNames.length) return undefined;
        const content = editor.view.dom;
        const openCompletion = (event: KeyboardEvent) => {
            if (editor.isEditable && event.ctrlKey && !event.altKey && !event.shiftKey && event.code === 'Space') {
                event.preventDefault();
                setPickerOpen(true);
            }
        };
        content.addEventListener('keydown', openCompletion);

        return () => content.removeEventListener('keydown', openCompletion);
    }, [editor, componentNames.length]);

    const observedDocument = useEditorState({
        editor,
        selector: ({ editor: current }) => (renderErrors.length ? current?.state.doc : undefined),
        equalityFn: (before, after) => before === after,
    });
    const diagnosticDocument = observedDocument ?? editor?.state.doc;
    const diagnosticTargets = useMemo(() => {
        if (!editor || !diagnosticDocument || !renderErrors.length) return [];
        let projected;
        try {
            if (session.serialize(editor.getJSON()) === sourceValue) {
                projected = session.projectDiagnosticSource(sourceValue);
            }
        } catch {
            // Diagnostics without a visual range remain available in the list.
        }

        return resolveVisualDiagnosticTargets(sourceValue, renderErrors, projected, diagnosticDocument);
    }, [editor, sourceValue, renderErrors, session, diagnosticDocument]);

    useEffect(() => {
        if (editor) setVisualDiagnostics(editor, diagnosticTargets);
    }, [editor, diagnosticTargets]);

    useEffect(() => {
        if (!editor || !fragmentInsertion || handledFragment.current === fragmentInsertion) return;
        handledFragment.current = fragmentInsertion;
        try {
            if (!editor.isEditable) throw new Error('Закройте редактирование атрибутов перед вставкой фрагмента.');
            const { state } = editor;
            const { $to } = state.selection;
            const fragment = state.schema.nodeFromJSON(session.createFragment(fragmentInsertion.id));
            let from = $to.pos;
            let to = from;
            for (let { depth } = $to; depth > 0; depth -= 1) {
                const container = $to.node(depth - 1);

                if (container.type.name === 'doc' || container.type.name === 'mdxComponent') {
                    const block = $to.node(depth);
                    const replaceEmpty = block.type.name === 'paragraph' && !block.content.size;
                    from = replaceEmpty ? $to.before(depth) : $to.after(depth);
                    to = $to.after(depth);
                    break;
                }
            }
            const transaction = state.tr.replaceWith(from, to, fragment);

            if (transaction.doc.nodeAt(from)?.attrs.sourceId !== fragment.attrs.sourceId) {
                throw new Error('Здесь нельзя вставить фрагмент.');
            }
            transaction.setSelection(NodeSelection.create(transaction.doc, from));
            session.serialize(transaction.doc.toJSON());
            editor.view.dispatch(closeHistory(transaction));
            editor.view.dispatch(
                closeHistory(editor.state.tr).setMeta('skipTrailingNode', true).setMeta('addToHistory', false),
            );
            editor.view.focus();
        } catch (failure) {
            // The incoming request is consumed once, and the editor reports its validation failure.
            // eslint-disable-next-line salute-rules/no-redundant-commit
            setError(failure instanceof Error ? failure.message : 'Не удалось вставить фрагмент.');
        } finally {
            onFragmentHandled?.();
        }
    }, [editor, fragmentInsertion, onFragmentHandled, session]);

    const insertComponent = (componentName: string) => {
        if (!editor?.isEditable || !componentNames.includes(componentName)) return;
        const { state } = editor;
        const { $to } = state.selection;
        const withChildren = componentAttributes(components?.[componentName]).some(
            (attribute) => attribute.name === CHILDREN_PROP,
        );
        const blockType = state.schema.nodes[withChildren ? 'mdxComponent' : 'mdxBlock'];
        const emptyParagraph = $to.parent.type.name === 'paragraph' && !$to.parent.content.size && $to.depth > 0;
        const replaceEmptyParagraph =
            emptyParagraph && $to.node(-1).canReplaceWith($to.index(-1), $to.indexAfter(-1), blockType);
        const insertAfterParagraph =
            emptyParagraph &&
            !replaceEmptyParagraph &&
            $to.node(-1).canReplaceWith($to.indexAfter(-1), $to.indexAfter(-1), blockType);
        const inline = !replaceEmptyParagraph && !insertAfterParagraph && $to.parent.isTextblock;
        try {
            const component = state.schema.nodeFromJSON(session.createComponent(componentName, withChildren, inline));
            const cursor = insertAfterParagraph ? $to.after() : $to.pos;
            const from = replaceEmptyParagraph ? $to.before() : cursor;
            const to = replaceEmptyParagraph ? $to.after() : from;
            const transaction = state.tr.replaceWith(from, to, component);

            if (!transaction.docChanged || transaction.doc.nodeAt(from)?.attrs.sourceId !== component.attrs.sourceId) {
                throw new Error('Недопустимая позиция для компонента');
            }
            transaction.setSelection(
                component.isAtom
                    ? NodeSelection.create(transaction.doc, from)
                    : TextSelection.create(transaction.doc, from + (inline ? 1 : 2)),
            );
            session.serialize(transaction.doc.toJSON());
            editor.view.dispatch(closeHistory(transaction));
            editor.view.dispatch(
                closeHistory(editor.state.tr).setMeta('skipTrailingNode', true).setMeta('addToHistory', false),
            );
            setPickerOpen(false);
            editor.commands.focus();
        } catch {
            setError('Здесь нельзя вставить компонент. Поставьте курсор в абзац и повторите попытку.');
        }
    };

    const insertCode = () => {
        if (!editor?.isEditable) return;
        const { state } = editor;
        const snippet = selectedCode(state);

        if (!snippet.trim()) return;
        const { $from, $to } = state.selection;
        const wholeBlocks =
            $from.depth > 0 &&
            $from.depth === $to.depth &&
            $from.node(-1) === $to.node(-1) &&
            $from.parentOffset === 0 &&
            $to.parentOffset === $to.parent.content.size;
        const from = wholeBlocks ? $from.before() : $from.pos;
        const to = wholeBlocks ? $to.after() : $to.pos;

        try {
            session.insertCode(snippet, !wholeBlocks, (content) => {
                const replacement = ProseMirrorFragment.fromJSON(state.schema, content.toJSON());
                const transaction = state.tr.step(new ReplaceStep(from, to, new Slice(replacement, 0, 0)));

                if (!transaction.docChanged) return;
                session.serialize(transaction.doc.toJSON());
                transaction.setSelection(TextSelection.near(transaction.doc.resolve(from + replacement.size)));
                editor.view.dispatch(closeHistory(transaction));
            });
            editor.commands.focus();
        } catch {
            setError('Не удалось разобрать выделенный текст как MDX или вставить его в это место.');
        }
    };

    const closeAttributes = () => {
        setAttributeEdit(undefined);
        editor?.commands.focus();
    };

    const openAttributes = async () => {
        if (!editor?.isEditable || readOnly) return;
        const component = selectedComponent(editor.state);

        if (!component) return;
        const source = session.serialize(editor.getJSON());
        const anchor = session.attributeAnchor(component.sourceId, editor.getJSON());
        const draft = anchor && (await createAttributeDraft(source, component.opening, anchor));

        if (!draft) {
            setError('Не удалось определить границы открывающего тега.');

            return;
        }
        setAttributeEdit({ source, draft, position: component.position, sourceId: component.sourceId });
    };

    const openComponentSettings = (component: Element | null | undefined) => {
        if (editor && component && selectVisualNode(editor, component)) {
            openAttributes().catch(() => setError('Не удалось открыть атрибуты компонента.'));
        }
    };

    return (
        <>
            {editor && (
                <VisualToolbar
                    editor={editor}
                    readOnly={readOnly || Boolean(attributeEdit)}
                    renderHeadingSelect={renderHeadingSelect}
                    openAttributes={openAttributes}
                    insertCode={insertCode}
                    hasComponents={componentNames.length > 0}
                    pickerOpen={pickerOpen}
                    openPicker={() => setPickerOpen((current) => !current)}
                />
            )}
            {pickerOpen && componentNames.length > 0 && !readOnly && !attributeEdit && (
                <ComponentPicker
                    names={componentNames}
                    labels={componentLabels}
                    onSelect={insertComponent}
                    onClose={() => {
                        setPickerOpen(false);
                        editor?.commands.focus();
                    }}
                />
            )}
            {attributeEdit && editor && !readOnly && (
                <VisualAttributesEditor
                    inDialog
                    draft={attributeEdit.draft}
                    controls={attributeControls}
                    language={attributeLanguage}
                    attributeDefinitions={componentAttributes(components?.[attributeEdit.draft.name])}
                    componentLabel={componentDescription(components?.[attributeEdit.draft.name])}
                    onClose={closeAttributes}
                    onApply={async (source, opening) => {
                        const { position, sourceId } = attributeEdit;
                        const node = editor.state.doc.nodeAt(position);

                        if (
                            session.serialize(editor.getJSON()) !== attributeEdit.source ||
                            node?.attrs.sourceId !== sourceId
                        ) {
                            throw new Error('MDX изменился. Откройте атрибуты заново.');
                        }

                        if (source !== attributeEdit.source) {
                            const field = typeof node.attrs.opening === 'string' ? 'opening' : 'raw';
                            const transaction = editor.state.tr.setNodeMarkup(position, undefined, {
                                ...node.attrs,
                                [field]: opening,
                                attributeCount: session.attributeCount(opening),
                                ...(node.attrs.label === 'img' && {
                                    imagePreview: session.imagePreview(opening) ?? null,
                                }),
                            });
                            session.acceptAttributeEdit(sourceId, opening, transaction.doc.toJSON(), source);
                            editor.view.dispatch(closeHistory(transaction));
                            onAttributeApplied?.(attributeEdit.source, source);
                        }
                        closeAttributes();
                    }}
                />
            )}
            {error && (
                <EditorErrorDialog title="Не удалось применить правку" message={error} onClose={() => setError(null)} />
            )}
            <EditorContent
                data-mdx-visual-viewport=""
                editor={editor}
                onClick={(event) => {
                    if (!(event.target instanceof Element)) return;
                    const toggle = event.target.closest('[data-mdx-image-toggle]');
                    const image = toggle
                        ?.closest('[data-mdx-image-card]')
                        ?.querySelector<HTMLImageElement>('img[data-mdx-image-src]');

                    if (toggle && image) {
                        event.preventDefault();
                        const expanded = toggle.getAttribute('aria-expanded') === 'true';

                        const src = image.dataset.mdxImageSrc;

                        if (src && !expanded && !image.hasAttribute('src')) image.src = src;
                        toggle.setAttribute('aria-expanded', String(!expanded));
                        image.hidden = expanded;

                        return;
                    }

                    if (!editor?.isEditable) return;
                    const fragment = event.target.closest('[data-mdx-fragment]');

                    if (fragment) {
                        if (selectVisualNode(editor, fragment)) editor.view.focus();

                        return;
                    }
                    const settings = event.target.closest('[data-mdx-component-settings]');

                    if (settings) {
                        event.preventDefault();
                        openComponentSettings(settings.closest('[data-mdx-component], [data-mdx-component-card]'));

                        return;
                    }
                    const attribute = event.target.closest(
                        '[data-mdx-component-card-label], [data-mdx-component-label]',
                    );
                    openComponentSettings(attribute?.closest('[data-mdx-component-card]'));
                }}
                onDoubleClick={(event) => {
                    if (!editor?.isEditable || !(event.target instanceof Element)) return;
                    const image = event.target.closest('[data-mdx-image-toggle]')?.closest('[data-mdx-image-card]');

                    if (image) {
                        openComponentSettings(image);

                        return;
                    }
                    const heading = event.target.closest('[data-mdx-component-label]');
                    const component = heading?.closest('[data-mdx-component]:not([data-mdx-component-card])');

                    if (!component) return;
                    event.preventDefault();
                    openComponentSettings(component);
                }}
            />
            {editor && diagnosticTargets.length > 0 && (
                <S.Diagnostics>
                    <summary>Замечания предпросмотра ({diagnosticTargets.length})</summary>
                    <ul className="mdx-visual-diagnostic-list">
                        {diagnosticTargets.map((target, index) => {
                            const message = `${target.line ? `Строка ${target.line}. ` : ''}${
                                target.error.message || target.error.reason || 'Ошибка MDX'
                            }`;

                            return (
                                <li key={index}>
                                    {target.from === undefined ? (
                                        message
                                    ) : (
                                        <button
                                            type="button"
                                            className="mdx-visual-diagnostic-action"
                                            onClick={() => revealVisualDiagnostic(editor, target)}
                                        >
                                            {message}
                                        </button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </S.Diagnostics>
            )}
        </>
    );
}

export function VisualEditor({
    name,
    labelId,
    value,
    readOnly,
    onChange,
    onImportError,
    onAttributeApplied,
    renderHeadingSelect,
    attributeControls,
    attributeLanguage,
    components,
    fragments,
    fragmentInsertion,
    onFragmentHandled,
    renderErrors,
}: Props) {
    const [loaded, setLoaded] = useState<{ source: string; session: Session } | null>(null);
    const lastEmitted = useRef<string | null>(null);
    const loadedCatalogue = useRef<{ fragments?: Fragment[]; components?: MdxComponents | null }>();

    useEffect(() => {
        if (
            value === lastEmitted.current &&
            loadedCatalogue.current?.fragments === fragments &&
            loadedCatalogue.current?.components === components
        ) {
            return undefined;
        }

        let active = true;
        lastEmitted.current = null;
        createVisualSession(value, fragments, components).then(
            (session) => {
                if (active) {
                    loadedCatalogue.current = { fragments, components };
                    setLoaded({ source: value, session });
                }
            },
            (error: unknown) => {
                if (active) onImportError(error instanceof Error ? error.message : 'Не удалось разобрать MDX.');
            },
        );

        return () => {
            active = false;
        };
    }, [value, onImportError, fragments, components]);

    const ready = loaded && (loaded.source === value || lastEmitted.current === value);

    return (
        <S.Surface data-mdx-visual-surface="" data-mdx-read-only={readOnly || undefined}>
            {ready ? (
                <VisualDocument
                    name={name}
                    labelId={labelId}
                    session={loaded.session}
                    readOnly={readOnly}
                    renderHeadingSelect={renderHeadingSelect}
                    attributeControls={attributeControls}
                    attributeLanguage={attributeLanguage}
                    components={components}
                    sourceValue={value}
                    renderErrors={renderErrors}
                    fragmentInsertion={fragmentInsertion}
                    onFragmentHandled={onFragmentHandled}
                    onAttributeApplied={onAttributeApplied}
                    onChange={(source) => {
                        if (source === (lastEmitted.current ?? loaded.source)) return;
                        lastEmitted.current = source;
                        onChange(source);
                    }}
                />
            ) : (
                <S.Status role="status">Открываем визуальный режим…</S.Status>
            )}
        </S.Surface>
    );
}
