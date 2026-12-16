import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState } from '@tiptap/react';
import type { Editor as TiptapEditor, JSONContent, NodeViewProps } from '@tiptap/react';
import { closeHistory } from '@tiptap/pm/history';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { AllSelection, NodeSelection, TextSelection, type EditorState } from '@tiptap/pm/state';
import {
    Fragment as ProseMirrorFragment,
    Slice,
    type Node as ProseMirrorNode,
    type ResolvedPos,
} from '@tiptap/pm/model';
import type { Extension } from '@codemirror/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';

import { ActionTooltip } from '../Editor/ActionTooltip';
import { ActionIcon } from '../Editor/ActionIcon';
import type { EditorProps, Fragment, MdxComponents, MdxRenderError } from '../Editor/Editor.types';
import { CHILDREN_PROP } from '../../constants';
import { componentAttributes, componentDescription, componentTitle } from '../../utils/componentManifest';
import { getKeyboardShortcuts } from '../../utils/keyboardShortcuts';
import { EditorDialog, EditorErrorDialog } from '../Editor/EditorErrorDialog';
import { LinkDialog } from '../Editor/LinkDialog';
import { createSourceLinkEdit, isAllowedLink, type LinkAttributes, type LinkEdit } from '../Editor/linkSource';

import { createVisualSession } from './model';
import { projectSourceCursor, projectVisualCursor, type SourceCursor } from './cursor';
import { jsxHeadingLevel, visualExtensions } from './extensions';
import { mdxCommentBody } from './componentLabels';
import { createAttributeDraft, type AttributeDraft } from './attributeSource';
import { VisualAttributesEditor } from './VisualAttributesEditor';
import { ComponentPicker } from './ComponentPicker';
import {
    resolveVisualDiagnosticTargets,
    revealVisualDiagnostic,
    type VisualDiagnosticTarget,
    setVisualDiagnostics,
    visualDiagnosticsExtension,
} from './diagnostics';
import * as S from './VisualEditor.styled';

type Session = Awaited<ReturnType<typeof createVisualSession>>;
export type FragmentInsertion = { id: string; position?: number };

type Props = {
    name: string;
    labelId?: string;
    value: string;
    readOnly: boolean;
    onChange(source: string): void;
    onImportError(message: string): void;
    validateAttributeCandidate?(before: string, after: string, signal: AbortSignal): Promise<MdxRenderError[]>;
    onApplyAttributeSource?(source: string): void;
    renderHeadingSelect?: EditorProps['renderHeadingSelect'];
    attributeControls?: EditorProps['attributeControls'];
    attributeLanguage?: Extension;
    components?: MdxComponents | null;
    componentsLoading?: boolean;
    fragments?: Fragment[];
    renderFragmentAction?: EditorProps['renderFragmentAction'];
    fragmentInsertion?: FragmentInsertion;
    fragmentPositionReader?: React.MutableRefObject<(() => number | undefined) | undefined>;
    onFragmentHandled?(): void;
    renderErrors?: MdxRenderError[];
    renderErrorsCurrent: boolean;
    initialCursor?: SourceCursor;
    cursorReader?: React.MutableRefObject<(() => SourceCursor | undefined) | undefined>;
};
const extensions = [...visualExtensions, visualDiagnosticsExtension];
const FragmentAction = React.createContext<EditorProps['renderFragmentAction']>(undefined);

function FragmentCard({ node }: NodeViewProps) {
    const renderAction = useContext(FragmentAction);
    const { title, fragmentId } = node.attrs;

    return (
        <NodeViewWrapper className="mdx-fragment-card-content">
            <span>Фрагмент: {title}</span>
            {fragmentId && renderAction && (
                <span
                    data-mdx-fragment-action=""
                    data-mdx-native-control=""
                    onClick={(event) => event.stopPropagation()}
                >
                    {renderAction({ documentId: fragmentId, title })}
                </span>
            )}
        </NodeViewWrapper>
    );
}

const extensionsWithFragmentAction = extensions.map((extension) =>
    extension.name === 'mdxFragment'
        ? extension.extend({
              addNodeView: () =>
                  ReactNodeViewRenderer(FragmentCard, {
                      attrs: ({ node }) => ({
                          'data-mdx-fragment': '',
                          'data-mdx-fragment-id': node.attrs.fragmentId || '',
                          contenteditable: 'false',
                      }),
                  }),
          })
        : extension,
);

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
const headings: HeadingLevel[] = [1, 2, 3, 4, 5, 6];
const headingOptions = [
    { value: 0, label: 'Абзац' },
    ...headings.map((value) => ({ value, label: `Заголовок ${value}` })),
];

function includesMdxContent({ selection, doc }: EditorState, entireBlock: boolean, protectMarkdownAtoms = true) {
    const blockRange = entireBlock ? selection.$from.blockRange(selection.$to) : null;
    const start = blockRange?.start ?? selection.from;
    const end = blockRange?.end ?? selection.to;
    let found = false;

    if (start < end) {
        doc.nodesBetween(start, end, (node, position) => {
            if (node.isText || found) return false;

            const protectedMdx = node.type.name.startsWith('mdx') && (node.isAtom || position >= start);

            if (protectedMdx || (protectMarkdownAtoms && node.isAtom)) found = true;

            return !found;
        });
    }

    return found;
}

function codeBlockRange({ selection, schema }: EditorState) {
    if (!(selection instanceof TextSelection)) return null;

    const range = selection.$from.blockRange(selection.$to);

    if (!range || !range.parent.canReplaceWith(range.startIndex, range.endIndex, schema.nodes.codeBlock)) return null;

    for (let index = range.startIndex; index < range.endIndex; index += 1) {
        const block = range.parent.child(index);

        if (!['paragraph', 'heading'].includes(block.type.name)) return null;
        for (let child = 0; child < block.childCount; child += 1) {
            const inline = block.child(child);

            if (!inline.isText && inline.type.name !== 'hardBreak') return null;
        }
    }

    return range;
}

function toggleVisualCodeBlock(editor: TiptapEditor) {
    if (editor.isActive('codeBlock')) {
        editor.chain().focus().toggleCodeBlock().run();

        return;
    }

    const { state } = editor;
    const range = codeBlockRange(state);

    if (!range) return;

    const lines: string[] = [];
    for (let index = range.startIndex; index < range.endIndex; index += 1) {
        const block = range.parent.child(index);
        lines.push(block.textBetween(0, block.content.size, '', '\n'));
    }

    const text = lines.join('\n');
    const codeBlock = state.schema.nodes.codeBlock.create(null, text ? state.schema.text(text) : undefined);
    const transaction = state.tr.replaceWith(range.start, range.end, codeBlock);
    const start = range.start + 1;
    const head = start + (state.selection.empty ? state.selection.$from.parentOffset : text.length);
    transaction.setSelection(TextSelection.create(transaction.doc, state.selection.empty ? head : start, head));
    editor.view.dispatch(closeHistory(transaction.scrollIntoView()));
    editor.view.focus();
}

function moveAfterCodeBlock(view: EditorView, end: number) {
    const { state } = view;
    const after = state.doc.resolve(end);
    const { nodeAfter } = after;
    const transaction = state.tr;

    if (!nodeAfter?.isTextblock || nodeAfter.type.spec.code) {
        const { paragraph } = state.schema.nodes;
        const index = after.index();

        if (!after.parent.canReplaceWith(index, index, paragraph)) return false;
        transaction.insert(end, paragraph.create());
    }

    transaction.setSelection(TextSelection.create(transaction.doc, end + 1)).scrollIntoView();
    view.dispatch(transaction);
    view.focus();

    return true;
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

function selectedComponent({ selection }: EditorState, name?: string) {
    let node = selection instanceof NodeSelection ? selection.node : undefined;

    if (name && node?.attrs.name !== name && node?.attrs.label !== name) node = undefined;
    let position = selection.from;
    let opening = node && componentOpening(node);
    for (let { depth } = selection.$from; !opening && depth > 0; depth -= 1) {
        const ancestor = selection.$from.node(depth);

        if (!name || ancestor.attrs.name === name) {
            node = ancestor;
            position = selection.$from.before(depth);
            opening = componentOpening(node);
        }
    }
    const sourceId = node?.attrs.sourceId;

    if (!opening || typeof sourceId !== 'number') return undefined;

    return { node, opening, position, sourceId };
}

function selectedJsxHeading({ selection }: EditorState) {
    const selectedLevel = selection instanceof NodeSelection ? jsxHeadingLevel(selection.node.attrs.name) : undefined;

    if (selectedLevel) return selectedLevel;

    for (const position of [selection.$from, selection.$to]) {
        for (let { depth } = position; depth > 0; depth -= 1) {
            const level = jsxHeadingLevel(position.node(depth).attrs.name);

            if (level) return level;
        }
    }

    return undefined;
}

function setSelectedTextStyle(editor: TiptapEditor, level: HeadingLevel | undefined) {
    const { state } = editor;
    const { selection, schema } = state;
    const { $from, $to } = selection;
    const block = $from.parent;

    if (!(selection instanceof TextSelection) || !$from.sameParent($to)) return false;

    const linkedText = !selection.empty && schema.marks.link.isInSet($from.nodeAfter?.marks ?? []);
    let withinLink = Boolean(linkedText);

    if (linkedText) {
        block.nodesBetween($from.parentOffset, $to.parentOffset, (node) => {
            if (!linkedText.isInSet(node.marks)) withinLink = false;

            return false;
        });
    }

    if (block.type === schema.nodes.mdxInlineComponent || withinLink) {
        const { mdxInlineHeading } = schema.marks;
        let { from, to } = selection;

        if (selection.empty) {
            from = $from.start();
            to = $from.end();
            block.forEach((node, offset) => {
                if (node.type !== schema.nodes.hardBreak) return;
                const at = $from.start() + offset;

                if (at < selection.from) from = at + 1;
                else if (at < to) to = at;
            });
        }
        const transaction = state.tr.removeMark(from, to, mdxInlineHeading);

        if (level) transaction.addMark(from, to, mdxInlineHeading.create({ level }));
        editor.view.dispatch(closeHistory(transaction.setMeta('skipTrailingNode', true).scrollIntoView()));
        editor.commands.focus();

        return true;
    }

    if (block.type !== schema.nodes.paragraph && block.type !== schema.nodes.heading) return false;

    if (selection.empty && ($from.depth < 2 || $from.node(-1).type !== schema.nodes.mdxComponent)) return false;

    const type = level ? schema.nodes.heading : schema.nodes.paragraph;

    if (type === block.type && (!level || block.attrs.level === level)) {
        return true;
    }

    const start = selection.empty ? 0 : $from.parentOffset;
    const end = selection.empty ? block.content.size : $to.parentOffset;
    const beforeContent = block.content.cut(0, start);
    const afterContent = block.content.cut(end);
    const before = beforeContent.size ? block.type.create({ ...block.attrs, sourceId: null }, beforeContent) : null;
    const selected = type.create(level ? { level } : null, block.content.cut(start, end));
    const after = afterContent.size ? block.type.create({ ...block.attrs, sourceId: null }, afterContent) : null;
    const position = $from.before();
    const blocks = ProseMirrorFragment.fromArray([before, selected, after].filter(Boolean));
    const parent = $from.node(-1);
    const index = $from.index(-1);

    if (!parent.canReplace(index, index + 1, blocks)) return true;
    const transaction = state.tr.replaceWith(position, position + block.nodeSize, blocks);
    const from = position + (before?.nodeSize ?? 0) + 1;
    const selectionStart = selection.empty ? from + $from.parentOffset : from;
    const selectionEnd = selection.empty ? selectionStart : from + selected.content.size;
    const [anchor, head] =
        selection.anchor <= selection.head ? [selectionStart, selectionEnd] : [selectionEnd, selectionStart];

    transaction.setSelection(TextSelection.create(transaction.doc, anchor, head));
    editor.view.dispatch(closeHistory(transaction.setMeta('skipTrailingNode', true).scrollIntoView()));
    editor.commands.focus();

    return true;
}

function VisualToolbar({
    editor,
    readOnly,
    renderHeadingSelect,
    attributeControls,
    openAttributes,
    openJsxLink,
    validateDocument,
    insertCode,
    hasComponents,
    componentsLoading,
    pickerOpen,
    openPicker,
    createComment,
    toggleComment,
    commentEdit,
    closeCommentEdit,
    acceptCommentEdit,
}: {
    editor: TiptapEditor;
    readOnly: boolean;
    renderHeadingSelect?: EditorProps['renderHeadingSelect'];
    attributeControls?: EditorProps['attributeControls'];
    openAttributes(): void;
    openJsxLink(): void;
    validateDocument(doc: JSONContent): void;
    insertCode(): void;
    hasComponents: boolean;
    componentsLoading?: boolean;
    pickerOpen: boolean;
    openPicker(): void;
    createComment(text: string, inline: boolean): JSONContent;
    toggleComment(): void;
    commentEdit: { position: number; raw: string; sourceId: number } | null;
    closeCommentEdit(): void;
    acceptCommentEdit(sourceId: number, raw: string, doc: JSONContent, apply: () => void): void;
}) {
    const [link, setLink] = useState<LinkAttributes | null>(null);
    const [newCommentPosition, setCommentPosition] = useState<number | null>(null);
    const [commentDraft, setCommentText] = useState<string | null>(null);
    const [commentError, setCommentError] = useState('');
    const commentPosition = commentEdit?.position ?? newCommentPosition;
    const commentText =
        commentDraft ??
        (commentEdit ? mdxCommentBody(commentEdit.raw)?.replace(/^ /u, '').replace(/ $/u, '') : '') ??
        '';
    const state = useEditorState({
        editor,
        selector: ({ editor: current }) => ({
            heading: headings.find((level) => current.isActive('heading', { level })) ?? 0,
            jsxHeading: selectedJsxHeading(current.state),
            textHeading: headings.find((level) => current.isActive('mdxInlineHeading', { level })),
            bold: current.isActive('bold'),
            italic: current.isActive('italic'),
            underline: current.isActive('underline'),
            strike: current.isActive('strike'),
            link: current.isActive('link'),
            jsxLink: Boolean(selectedComponent(current.state, 'a')),
            bulletList: current.isActive('bulletList'),
            orderedList: current.isActive('orderedList'),
            blockquote: current.isActive('blockquote') || Boolean(selectedComponent(current.state, 'blockquote')),
            code: current.isActive('code'),
            codeBlock: current.isActive('codeBlock'),
            canInsertCodeBlock: Boolean(codeBlockRange(current.state)),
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
        if (state.jsxLink) openJsxLink();
        else setLink({ href: '', ...editor.getAttributes('link') });
    }, [editor, state.jsxLink, openJsxLink]);

    const closeLink = () => {
        setLink(null);
        editor.commands.focus();
    };

    const applyLink = (attributes: LinkAttributes) => {
        if (readOnly || state.jsxLink || state.codeBlock) throw new Error('Здесь нельзя вставить ссылку.');
        const selection = editor.chain().focus();

        if (editor.state.selection.empty && !state.link) {
            selection.insertContent({
                type: 'text',
                text: attributes.href,
                marks: [{ type: 'link', attrs: attributes }],
            });
        } else {
            selection.extendMarkRange('link').setLink(attributes);
        }
        selection
            .command(({ tr }) => {
                validateDocument(tr.doc.toJSON());
                closeHistory(tr);

                return true;
            })
            .run();
        closeLink();
    };

    useEffect(() => {
        const content = editor.view.dom;
        const handleKey = (event: KeyboardEvent) => {
            if (!readOnly && (event.metaKey || event.ctrlKey) && event.key === '/') {
                event.preventDefault();
                toggleComment();

                return;
            }

            if (!readOnly && !state.codeBlock && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                startLink();
            }
        };

        content.addEventListener('keydown', handleKey);

        return () => content.removeEventListener('keydown', handleKey);
    }, [editor, readOnly, startLink, state.codeBlock, toggleComment]);

    const headingValue = state.jsxHeading ?? state.textHeading ?? state.heading;
    const headingDisabled = readOnly || state.jsxHeading !== undefined;
    const setHeading = (value: number) => {
        if (headingDisabled) return;
        const level = headings.find((heading) => heading === value);

        if ((level || value === 0) && setSelectedTextStyle(editor, level)) return;

        if (level) editor.chain().focus().setHeading({ level }).run();
        else if (value === 0) editor.chain().focus().setParagraph().run();
    };

    const { mac, windows, modifier, addComponent } = getKeyboardShortcuts();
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
                        bold: ` · ${modifier}+B`,
                        italic: !hasComponents || mac || windows ? ` · ${modifier}+I` : '',
                        underline: ` · ${modifier}+U`,
                        link: ` · ${modifier}+K`,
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
            <S.Toolbar data-mdx-formatting="" role="group" aria-label="Форматирование MDX">
                <ActionTooltip text={`Отменить · ${modifier}+Z`}>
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
                <ActionTooltip text={`Повторить · ${modifier}+Shift+Z`}>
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
                        value: headingValue,
                        options: headingOptions,
                        disabled: headingDisabled,
                        onChange: setHeading,
                    })
                ) : (
                    <select
                        aria-label="Стиль текста"
                        value={headingValue}
                        disabled={headingDisabled}
                        onChange={(event) => setHeading(Number(event.currentTarget.value))}
                    >
                        {headingOptions.map(({ value, label }) => (
                            <option key={value} value={value}>
                                {headingValue === value ? '✓ ' : ''}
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
                {toggle('link', 'Ссылка', state.link || state.jsxLink || link !== null, startLink, state.codeBlock)}
                {toggle('bullets', 'Маркированный список', state.bulletList, () =>
                    editor.chain().focus().toggleBulletList().run(),
                )}
                {toggle('ordered', 'Нумерованный список', state.orderedList, () =>
                    editor.chain().focus().toggleOrderedList().run(),
                )}
                {toggle('quote', 'Цитата', state.blockquote, () => editor.chain().focus().toggleBlockquote().run())}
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
                    () => toggleVisualCodeBlock(editor),
                    !state.codeBlock && !state.canInsertCodeBlock,
                )}
                <ActionTooltip text="Вставить как код (E на выделении)">
                    <button
                        type="button"
                        aria-label="Вставить как код"
                        aria-keyshortcuts="E"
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
                <ActionTooltip text="Добавить комментарий">
                    <button
                        type="button"
                        aria-label="Добавить комментарий"
                        disabled={readOnly}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                            if (!editor.state.selection.empty) {
                                toggleComment();

                                return;
                            }
                            setCommentPosition(
                                editor.isFocused ? editor.state.selection.to : editor.state.doc.content.size,
                            );
                            setCommentText('');
                            setCommentError('');
                        }}
                    >
                        <ActionIcon name="comment" />
                    </button>
                </ActionTooltip>
                {(hasComponents || componentsLoading) && (
                    <ActionTooltip text={`Добавить компонент · ${addComponent}`}>
                        <button
                            type="button"
                            aria-label="Добавить компонент"
                            data-mdx-add-component=""
                            aria-expanded={pickerOpen}
                            disabled={readOnly || componentsLoading}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={openPicker}
                        >
                            <ActionIcon name="component" />
                            Добавить компонент
                        </button>
                    </ActionTooltip>
                )}
            </S.Toolbar>
            {commentPosition !== null &&
                !readOnly &&
                (() => {
                    const close = () => {
                        setCommentPosition(null);
                        setCommentText(null);
                        setCommentError('');
                        closeCommentEdit();
                    };
                    const body = (
                        <form
                            onSubmit={(event) => {
                                event.preventDefault();

                                if (!commentText.trim() || commentText.includes('*/')) {
                                    setCommentError('Введите текст без последовательности */.');

                                    return;
                                }
                                try {
                                    const position = Math.min(commentPosition, editor.state.doc.content.size);

                                    if (commentEdit) {
                                        const node = editor.state.doc.nodeAt(position);

                                        if (
                                            !node ||
                                            node.attrs.sourceId !== commentEdit.sourceId ||
                                            node.attrs.raw !== commentEdit.raw
                                        ) {
                                            throw new Error('Комментарий изменился. Откройте его снова.');
                                        }
                                        const transaction = editor.state.tr.setNodeMarkup(position, undefined, {
                                            ...node.attrs,
                                            raw: `{/* ${commentText} */}`,
                                        });
                                        acceptCommentEdit(
                                            commentEdit.sourceId,
                                            transaction.doc.nodeAt(position)!.attrs.raw,
                                            transaction.doc.toJSON(),
                                            () => editor.view.dispatch(closeHistory(transaction)),
                                        );
                                        close();

                                        return;
                                    }
                                    const inserted = editor
                                        .chain()
                                        .focus()
                                        .insertContentAt(position, createComment(commentText, false))
                                        .command(({ tr }) => {
                                            validateDocument(tr.doc.toJSON());
                                            closeHistory(tr);

                                            return true;
                                        })
                                        .run();

                                    if (!inserted) throw new Error('Не удалось вставить комментарий в это место.');
                                    close();
                                } catch (failure) {
                                    setCommentError(
                                        failure instanceof Error ? failure.message : 'Не удалось вставить комментарий.',
                                    );
                                }
                            }}
                        >
                            <label htmlFor="mdx-comment-text">
                                Текст комментария
                                <textarea
                                    id="mdx-comment-text"
                                    aria-label="Текст комментария"
                                    value={commentText}
                                    onChange={(event) => setCommentText(event.target.value)}
                                />
                            </label>
                            {commentError && <p role="alert">{commentError}</p>}
                            <button type="button" onClick={close}>
                                Отмена
                            </button>
                            <button type="submit">
                                {commentEdit ? 'Сохранить комментарий' : 'Добавить комментарий'}
                            </button>
                        </form>
                    );

                    return (
                        attributeControls?.dialog?.({
                            title: commentEdit ? 'Редактировать комментарий' : 'Новый комментарий',
                            closeLabel: 'Закрыть редактор комментария',
                            children: body,
                            onClose: close,
                        }) ?? (
                            <EditorDialog
                                title={commentEdit ? 'Редактировать комментарий' : 'Новый комментарий'}
                                compact
                                onClose={close}
                            >
                                {body}
                            </EditorDialog>
                        )
                    );
                })()}
            {link && !readOnly && (
                <LinkDialog
                    initial={link}
                    controls={attributeControls}
                    onClose={closeLink}
                    onApply={applyLink}
                    onRemove={
                        state.link
                            ? () => {
                                  const chain = editor.chain().focus().extendMarkRange('link');
                                  chain.unsetLink().run();
                                  closeLink();
                              }
                            : undefined
                    }
                />
            )}
        </>
    );
}

function updateImagePreview(image: HTMLImageElement, settled = image.complete) {
    const card = image.closest('[data-mdx-image-card]');
    const loading = card?.querySelector<HTMLElement>('[data-mdx-image-loading]');
    const size = card?.querySelector<HTMLElement>('[data-mdx-image-size]');

    if (!loading || !size) return;

    loading.hidden = image.hidden || settled;
    size.textContent =
        size.dataset.mdxImageSize ||
        (settled && image.naturalWidth && image.naturalHeight && `${image.naturalWidth} × ${image.naturalHeight}`) ||
        '';
    size.hidden = image.hidden || !size.textContent;
}

function settleImagePreview({ target }: React.SyntheticEvent) {
    if (target instanceof Element && target.matches('img[data-mdx-image-src]')) {
        updateImagePreview(target as HTMLImageElement, true);
    }
}

function placeFragment(state: EditorState, fragment: ProseMirrorNode, session: Session, position?: number) {
    const $to = state.doc.resolve(Math.min(position ?? state.doc.content.size, state.doc.content.size));
    const candidates: { from: number; to: number }[] = [];

    if (!$to.depth) candidates.push({ from: $to.pos, to: $to.pos });
    for (let { depth } = $to; depth > 0; depth -= 1) {
        const parent = $to.node(depth - 1);

        if (parent.type.name === 'doc' || parent.type.name === 'mdxComponent') {
            const block = $to.node(depth);
            const emptyParagraph = block.type.name === 'paragraph' && !block.content.size;
            const end = $to.after(depth);
            candidates.push({ from: emptyParagraph ? $to.before(depth) : end, to: end });
        }
    }

    let error: unknown;
    for (const { from, to } of candidates) {
        try {
            const transaction = state.tr.replaceWith(from, to, fragment);

            if (transaction.doc.nodeAt(from)?.attrs.sourceId === fragment.attrs.sourceId) {
                session.serialize(transaction.doc.toJSON());

                return transaction.setSelection(NodeSelection.create(transaction.doc, from));
            }
        } catch (failure) {
            // Compact JSX can allow a block in the editor schema but fail the MDX round trip.
            error = failure;
        }
    }

    throw error ?? new Error('Здесь нельзя вставить фрагмент.');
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
    componentsLoading,
    sourceValue,
    initialCursor,
    cursorReader,
    renderErrors,
    renderErrorsCurrent,
    fragmentInsertion,
    fragmentPositionReader,
    onFragmentHandled,
    onChange,
    validateAttributeCandidate,
    onApplyAttributeSource,
}: {
    name: string;
    labelId?: string;
    session: Session;
    readOnly: boolean;
    renderHeadingSelect?: EditorProps['renderHeadingSelect'];
    attributeControls?: EditorProps['attributeControls'];
    attributeLanguage?: Extension;
    components?: MdxComponents | null;
    componentsLoading?: boolean;
    sourceValue: string;
    renderErrors?: MdxRenderError[];
    renderErrorsCurrent: boolean;
    initialCursor?: SourceCursor;
    cursorReader?: React.MutableRefObject<(() => SourceCursor | undefined) | undefined>;
    fragmentInsertion?: FragmentInsertion;
    fragmentPositionReader: Props['fragmentPositionReader'];
    onFragmentHandled?(): void;
    onChange(source: string): void;
    validateAttributeCandidate: Props['validateAttributeCandidate'];
    onApplyAttributeSource: Props['onApplyAttributeSource'];
}) {
    const [error, setError] = useState<string | null>(null);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [commentEdit, setCommentEdit] = useState<{ position: number; raw: string; sourceId: number } | null>(null);
    const pickerOpenedWithFocus = useRef(false);
    const dismissError = () => setError(null);
    const componentNames = useMemo(
        () =>
            Object.keys(components ?? {})
                .filter((componentName) => /^[A-Z][\w:-]*(?:\.[A-Za-z_$][\w$]*)*$/.test(componentName))
                .sort((a, b) => a.localeCompare(b)),
        [components],
    );
    const componentLabels = useMemo(
        () =>
            Object.fromEntries(
                componentNames.map((name) => [
                    name,
                    componentTitle(components?.[name]) ? `${name} (${componentTitle(components?.[name])})` : name,
                ]),
            ),
        [componentNames, components],
    );
    const [jsxLinkEdit, setJsxLinkEdit] = useState<{
        source: string;
        edit: LinkEdit;
        position: number;
        sourceId: number;
    }>();
    const [attributeEdit, setAttributeEdit] = useState<{
        source: string;
        draft: AttributeDraft;
        position: number;
        sourceId: number;
        creating: boolean;
        componentName: string;
    }>();
    const lastContent = useRef<JSONContent>(session.content);
    const commentRestorations = useRef(
        new Map<number, { session: Session; before: ProseMirrorNode; after: ProseMirrorNode }>(),
    );
    const handledFragment = useRef<typeof fragmentInsertion>();
    const openAttributesRef = useRef<() => void>(() => {});
    const editorExtensions = useContext(FragmentAction) ? extensionsWithFragmentAction : extensions;
    const editor = useEditor(
        {
            extensions: editorExtensions,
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
                    click: (view, event) => {
                        if (
                            !view.editable ||
                            !(event.target instanceof HTMLElement) ||
                            event.target.tagName !== 'PRE'
                        ) {
                            return false;
                        }

                        const position = view.state.doc.resolve(view.posAtDOM(event.target, 0));

                        if (!position.parent.type.spec.code || !moveAfterCodeBlock(view, position.after())) {
                            return false;
                        }

                        event.preventDefault();

                        return true;
                    },
                    cut: (view, event) => {
                        if (!includesMdxContent(view.state, false, false)) return false;
                        event.preventDefault();
                        setError('Вырезать компоненты и выражения MDX можно в режиме кода.');

                        return true;
                    },
                },
                handleKeyDown: (view, event) => {
                    if (
                        view.editable &&
                        !event.isComposing &&
                        event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.shiftKey &&
                        event.key === 'Enter' &&
                        selectedComponent(view.state)
                    ) {
                        openAttributesRef.current();

                        return true;
                    }

                    if (!view.editable || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
                        return false;
                    }
                    const { selection, doc } = view.state;

                    if (
                        event.key === 'Enter' &&
                        (selection instanceof GapCursor || selection instanceof NodeSelection)
                    ) {
                        const { $from } = selection;
                        const { paragraph, hardBreak } = view.state.schema.nodes;

                        if (
                            event.shiftKey &&
                            $from.nodeAfter?.isInline &&
                            $from.parent.canReplaceWith($from.index(), $from.index(), hardBreak)
                        ) {
                            const transaction = view.state.tr.insert($from.pos, hardBreak.create());
                            transaction.setSelection(TextSelection.create(transaction.doc, $from.pos + 1));
                            view.dispatch(closeHistory(transaction).scrollIntoView());

                            return true;
                        }

                        if (
                            $from.nodeAfter?.isBlock &&
                            $from.parent.canReplaceWith($from.index(), $from.index(), paragraph)
                        ) {
                            const transaction = view.state.tr.insert(
                                $from.pos,
                                paragraph.create(null, event.shiftKey ? hardBreak.create() : undefined),
                            );
                            transaction.setSelection(
                                TextSelection.create(transaction.doc, $from.pos + (event.shiftKey ? 2 : 1)),
                            );
                            view.dispatch(closeHistory(transaction).scrollIntoView());

                            return true;
                        }
                    }

                    if (!event.shiftKey && selection instanceof TextSelection && selection.empty) {
                        const { $head } = selection;
                        const { parentOffset, parent } = $head;
                        const before = event.key === 'ArrowLeft' && parentOffset === 0;
                        const after = event.key === 'ArrowRight' && parentOffset === parent.content.size;

                        if ((before || after) && parent.type.name === 'mdxInlineComponent') {
                            if (
                                after &&
                                $head.depth >= 2 &&
                                $head.node($head.depth - 1).type.name === 'paragraph' &&
                                $head.after() === $head.end($head.depth - 1) &&
                                $head.after($head.depth - 1) === doc.content.size &&
                                moveAfterCodeBlock(view, $head.after($head.depth - 1))
                            ) {
                                return true;
                            }
                            const position = before ? $head.before() : $head.after();
                            view.dispatch(
                                view.state.tr.setSelection(TextSelection.create(doc, position)).scrollIntoView(),
                            );

                            return true;
                        }
                    }

                    if (event.shiftKey || !['Backspace', 'Delete', 'ArrowRight'].includes(event.key)) return false;

                    if (event.key === 'ArrowRight') {
                        const { $head } = selection;

                        return (
                            selection.empty &&
                            Boolean($head.parent.type.spec.code) &&
                            $head.parentOffset === $head.parent.content.size &&
                            moveAfterCodeBlock(view, $head.after())
                        );
                    }
                    const transaction = view.state.tr;

                    if (selection instanceof AllSelection) {
                        transaction.deleteSelection().setDocAttribute('mdxCleared', true);
                        view.dispatch(closeHistory(transaction).scrollIntoView());
                        view.dispatch(closeHistory(view.state.tr));

                        return true;
                    }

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
        [session, editorExtensions],
    );

    const pendingCursor = useRef(initialCursor);
    useLayoutEffect(() => {
        if (!editor || !pendingCursor.current) return;
        const cursor = pendingCursor.current;
        pendingCursor.current = undefined;
        const position = projectVisualCursor(session, editor.state.doc, cursor);

        if (position === undefined) return;

        editor.commands.focus(position, { scrollIntoView: true });
    }, [editor, session]);

    useLayoutEffect(() => {
        if (!cursorReader || !editor) return undefined;

        cursorReader.current = () =>
            projectSourceCursor(session, editor.state.doc, sourceValue, editor.state.selection.head);

        return () => {
            cursorReader.current = undefined;
        };
    }, [cursorReader, editor, session, sourceValue]);

    useLayoutEffect(() => {
        if (!editor || !fragmentPositionReader) return undefined;
        fragmentPositionReader.current = () => (editor.isFocused ? editor.state.selection.to : undefined);

        return () => {
            fragmentPositionReader.current = undefined;
        };
    }, [editor, fragmentPositionReader]);

    useEffect(() => {
        editor?.setEditable(!readOnly && !attributeEdit && !jsxLinkEdit, false);
    }, [editor, readOnly, attributeEdit, jsxLinkEdit]);

    useEffect(() => {
        if (!editor || !componentNames.length) return undefined;
        const content = editor.view.dom;
        const openCompletion = (event: KeyboardEvent) => {
            const { windows } = getKeyboardShortcuts();
            const keyI = event.code === 'KeyI' || event.key.toLowerCase() === 'i';
            const controlOnly = event.ctrlKey && !event.metaKey;
            const activatesPicker = controlOnly && (event.code === 'Space' || (!windows && keyI));

            if (editor.isEditable && !event.altKey && !event.shiftKey && !event.isComposing && activatesPicker) {
                event.preventDefault();
                event.stopImmediatePropagation();
                pickerOpenedWithFocus.current = true;
                setPickerOpen(true);
            }
        };
        content.addEventListener('keydown', openCompletion, true);

        return () => content.removeEventListener('keydown', openCompletion, true);
    }, [editor, componentNames.length]);

    const observedDocument = useEditorState({
        editor,
        selector: ({ editor: current }) =>
            renderErrorsCurrent && renderErrors?.length ? current?.state.doc : undefined,
        equalityFn: (before, after) => before === after,
    });
    const diagnosticDocument = observedDocument ?? editor?.state.doc;
    const resolvedTargets = useMemo(() => {
        if (!renderErrors?.length) return [];

        if (!renderErrorsCurrent || !editor || !diagnosticDocument) return undefined;
        try {
            if (session.serialize(diagnosticDocument.toJSON()) !== sourceValue) return undefined;
            const projected = session.projectDiagnosticSource(sourceValue);

            return resolveVisualDiagnosticTargets(sourceValue, renderErrors, projected, diagnosticDocument);
        } catch {
            return undefined;
        }
    }, [editor, sourceValue, renderErrors, renderErrorsCurrent, session, diagnosticDocument]);
    const diagnosticTargets: VisualDiagnosticTarget[] =
        resolvedTargets ?? renderErrors?.map((error) => ({ error })) ?? [];

    useLayoutEffect(() => {
        if (editor && resolvedTargets) setVisualDiagnostics(editor, resolvedTargets);
    }, [editor, resolvedTargets]);

    useEffect(() => {
        if (!editor || !fragmentInsertion || handledFragment.current === fragmentInsertion) return;
        handledFragment.current = fragmentInsertion;
        try {
            if (!editor.isEditable) throw new Error('Закройте редактирование атрибутов перед вставкой фрагмента.');
            const { state } = editor;
            const fragment = state.schema.nodeFromJSON(session.createFragment(fragmentInsertion.id));
            const transaction = placeFragment(state, fragment, session, fragmentInsertion.position);
            editor.view.dispatch(closeHistory(transaction));
            editor.view.dispatch(
                closeHistory(editor.state.tr).setMeta('skipTrailingNode', true).setMeta('addToHistory', false),
            );
            editor.view.focus();
            const card = editor.view.nodeDOM(editor.state.selection.from);

            if (card instanceof HTMLElement) card.scrollIntoView?.({ block: 'nearest' });
        } catch (failure) {
            // The incoming request is consumed once, and the editor reports its validation failure.
            // eslint-disable-next-line salute-rules/no-redundant-commit
            setError(failure instanceof Error ? failure.message : 'Не удалось вставить фрагмент.');
        } finally {
            onFragmentHandled?.();
        }
    }, [editor, fragmentInsertion, onFragmentHandled, session]);

    const openAttributes = async (creating = false) => {
        if (!editor?.isEditable || readOnly) return;
        const component = selectedComponent(editor.state);

        if (!component) return;

        const { doc } = editor.state;
        try {
            const json = doc.toJSON();
            const source = session.serialize(json);
            const anchor = session.attributeAnchor(component.sourceId, json);
            const draft = anchor && (await createAttributeDraft(source, component.opening, anchor));

            if (editor.state.doc !== doc) return;

            if (!draft) throw new Error('Не удалось определить границы открывающего тега.');
            const componentName = doc.nodeAt(component.position)?.attrs.commentLabel ?? '';
            setAttributeEdit({
                source,
                draft,
                position: component.position,
                sourceId: component.sourceId,
                creating,
                componentName,
            });
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Не удалось открыть атрибуты компонента.');
        }
    };

    openAttributesRef.current = () => {
        openAttributes();
    };

    const insertComponent = (componentName: string) => {
        if (!editor?.isEditable || !componentNames.includes(componentName)) return false;
        const { state } = editor;
        const $to = pickerOpenedWithFocus.current ? state.selection.$to : state.doc.resolve(state.doc.content.size);
        const attributes = componentAttributes(components?.[componentName]);
        const needsAttributes = attributes.some(({ name, required }) => name !== CHILDREN_PROP && required);
        const withChildren = attributes.some((attribute) => attribute.name === CHILDREN_PROP);
        const blockType = state.schema.nodes[withChildren ? 'mdxComponent' : 'mdxBlock'];
        const positions: { from: number; to: number; inline: boolean }[] = [];
        const emptyParagraph = $to.depth > 0 && $to.parent.type.name === 'paragraph' && !$to.parent.content.size;

        if (emptyParagraph && $to.node(-1).canReplaceWith($to.index(-1), $to.indexAfter(-1), blockType)) {
            positions.push({ from: $to.before(), to: $to.after(), inline: false });
        } else if ($to.parent.isTextblock && !$to.parent.type.spec.code && !emptyParagraph) {
            positions.push({ from: $to.pos, to: $to.pos, inline: true });
        } else if ($to.parent.canReplaceWith($to.index(), $to.index(), blockType)) {
            positions.push({ from: $to.pos, to: $to.pos, inline: false });
        }

        for (let { depth } = $to; depth > 0; depth -= 1) {
            const index = $to.indexAfter(depth - 1);

            if ($to.node(depth - 1).canReplaceWith(index, index, blockType)) {
                const after = $to.after(depth);
                positions.push({ from: after, to: after, inline: false });
            }
        }

        const nodes = new Map<boolean, ProseMirrorNode>();
        const insertAt = ({ from, to, inline }: (typeof positions)[number]) => {
            try {
                const component =
                    nodes.get(inline) ??
                    state.schema.nodeFromJSON(session.createComponent(componentName, withChildren, inline));
                nodes.set(inline, component);
                const transaction = state.tr.replaceWith(from, to, component);

                if (
                    !transaction.docChanged ||
                    transaction.doc.nodeAt(from)?.attrs.sourceId !== component.attrs.sourceId
                ) {
                    return undefined;
                }
                transaction.setSelection(
                    component.isAtom
                        ? NodeSelection.create(transaction.doc, from)
                        : TextSelection.create(transaction.doc, from + (inline ? 1 : 2)),
                );
                session.serialize(transaction.doc.toJSON());

                return transaction;
            } catch {
                // Try the next block boundary if the current Markdown context cannot contain the component.
                return undefined;
            }
        };

        setPickerOpen(false);
        for (const position of positions) {
            const transaction = insertAt(position);

            if (transaction) {
                editor.view.dispatch(closeHistory(transaction));
                editor.view.dispatch(
                    closeHistory(editor.state.tr).setMeta('skipTrailingNode', true).setMeta('addToHistory', false),
                );

                if (needsAttributes) openAttributes(true);
                else editor.commands.focus();

                return true;
            }
        }
        setError('Не удалось вставить компонент рядом с текущим блоком.');

        return false;
    };

    const toggleComment = () => {
        if (!editor?.isEditable) return;
        const { state } = editor;
        const { selection } = state;
        try {
            if (selection instanceof NodeSelection && selection.node.attrs.label === 'Комментарий MDX') {
                const restoration = commentRestorations.current.get(selection.node.attrs.sourceId);

                if (restoration?.session === session && state.doc.eq(restoration.after)) {
                    const transaction = state.tr.replaceWith(0, state.doc.content.size, restoration.before.content);
                    session.serialize(transaction.doc.toJSON());
                    editor.view.dispatch(closeHistory(transaction));
                    editor.commands.focus();

                    return;
                }
                const body = mdxCommentBody(selection.node.attrs.raw)?.replace(/^ /u, '').replace(/ $/u, '');

                if (!body?.trim()) return;
                session.insertCode(body, false, (content) => {
                    const replacement = ProseMirrorFragment.fromJSON(state.schema, content.toJSON());
                    const transaction = state.tr.replaceWith(selection.from, selection.to, replacement);
                    session.serialize(transaction.doc.toJSON());
                    editor.view.dispatch(closeHistory(transaction));
                });
            } else {
                const { $from, $to } = selection;
                const from = selection.empty ? $from.start() : selection.from;
                const to = selection.empty ? $from.end() : selection.to;
                const whole = $from.depth > 0 && $from.sameParent($to) && from === $from.start() && to === $to.end();
                const text = session.serializeSelection(state.doc.cut(from, to).toJSON());

                if (!text.trim() || text.includes('*/')) {
                    throw new Error('Выбранный текст нельзя заключить в комментарий.');
                }
                const node = state.schema.nodeFromJSON(session.createComment(text, false));
                const transaction = state.tr.replaceRangeWith(
                    whole ? $from.before() : from,
                    whole ? $to.after() : to,
                    node,
                );
                session.serialize(transaction.doc.toJSON());

                if (!whole && $from.sameParent($to)) {
                    commentRestorations.current.set(node.attrs.sourceId, {
                        session,
                        before: state.doc,
                        after: transaction.doc,
                    });
                }
                editor.view.dispatch(closeHistory(transaction));
            }
            editor.commands.focus();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Не удалось изменить комментарий.');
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
        setJsxLinkEdit(undefined);
        setTimeout(() => editor?.commands.focus(), 0);
    };

    const openJsxLink = async () => {
        if (!editor?.isEditable || readOnly) return;
        const component = selectedComponent(editor.state, 'a');

        if (!component) return;
        try {
            const doc = editor.getJSON();
            const anchor = session.attributeAnchor(component.sourceId, doc);

            if (!anchor) throw new Error('Не удалось определить границы ссылки.');
            const edit = await createSourceLinkEdit(anchor.source, anchor.offset, anchor.offset);

            if (session.serialize(editor.getJSON()) !== anchor.source) return;

            if (!edit.initial || edit.from !== anchor.offset) throw new Error('Не удалось прочитать атрибуты ссылки.');
            setJsxLinkEdit({ edit, source: anchor.source, position: component.position, sourceId: component.sourceId });
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Не удалось открыть ссылку.');
        }
    };

    const applyOpening = (
        reference: { source: string; position: number; sourceId: number },
        source: string,
        opening: string,
        componentName?: string,
    ) => {
        const { position, sourceId } = reference;
        const node = editor?.state.doc.nodeAt(position);

        if (!editor || session.serialize(editor.getJSON()) !== reference.source || node?.attrs.sourceId !== sourceId) {
            throw new Error('MDX изменился. Откройте настройки заново.');
        }

        if (source !== reference.source || componentName !== undefined) {
            const transaction = editor.state.tr;
            const finalize = () =>
                componentName === undefined ? source : session.setComponentName(transaction, position, componentName);
            const field = typeof node.attrs.opening === 'string' ? 'opening' : 'raw';
            let result: string;

            if (source !== reference.source) {
                transaction.setNodeMarkup(position, undefined, {
                    ...node.attrs,
                    [field]: opening,
                    attributeCount: session.attributeCount(opening),
                    ...(node.attrs.label === 'img' && { imagePreview: session.imagePreview(opening) ?? null }),
                });
                result = session.acceptAttributeEdit(sourceId, opening, transaction.doc.toJSON(), source, finalize);
            } else result = finalize();

            if (result !== reference.source) {
                editor.view.dispatch(closeHistory(transaction.setMeta('skipTrailingNode', true)));
            }
        }
        closeAttributes();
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
                    acceptCommentEdit={(id, raw, doc, apply) => session.acceptCommentEdit(id, raw, doc, apply)}
                    commentEdit={commentEdit}
                    closeCommentEdit={() => setCommentEdit(null)}
                    toggleComment={toggleComment}
                    createComment={(text, inline) => session.createComment(text, inline)}
                    editor={editor}
                    readOnly={readOnly || Boolean(attributeEdit || jsxLinkEdit)}
                    renderHeadingSelect={renderHeadingSelect}
                    attributeControls={attributeControls}
                    openAttributes={() => openAttributes()}
                    openJsxLink={openJsxLink}
                    validateDocument={session.serialize}
                    insertCode={insertCode}
                    hasComponents={componentNames.length > 0}
                    componentsLoading={componentsLoading}
                    pickerOpen={pickerOpen}
                    openPicker={() => {
                        if (!pickerOpen) pickerOpenedWithFocus.current = editor.view.hasFocus();
                        setPickerOpen(!pickerOpen);
                    }}
                />
            )}
            {pickerOpen && componentNames.length > 0 && !readOnly && !attributeEdit && (
                <ComponentPicker
                    names={componentNames}
                    labels={componentLabels}
                    descriptions={Object.fromEntries(
                        componentNames.map((name) => [name, componentDescription(components?.[name]) ?? '']),
                    )}
                    controls={attributeControls}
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
                    creating={attributeEdit.creating}
                    controls={attributeControls}
                    language={attributeLanguage}
                    attributeDefinitions={componentAttributes(components?.[attributeEdit.draft.name]).filter(
                        ({ name }) => name !== CHILDREN_PROP,
                    )}
                    componentLabel={
                        componentTitle(components?.[attributeEdit.draft.name])
                            ? `${attributeEdit.draft.name} (${componentTitle(components?.[attributeEdit.draft.name])})`
                            : attributeEdit.draft.name
                    }
                    initialComponentName={attributeEdit.componentName}
                    onClose={closeAttributes}
                    validatePreview={validateAttributeCandidate}
                    baseline={attributeEdit.source}
                    onApplySource={
                        onApplyAttributeSource &&
                        ((source) => {
                            if (session.serialize(editor.getJSON()) !== attributeEdit.source) {
                                throw new Error('MDX изменился. Откройте настройки заново.');
                            }
                            onApplyAttributeSource(source);
                        })
                    }
                    onApply={async (source, opening, componentName) => {
                        applyOpening(attributeEdit, source, opening, componentName);
                    }}
                />
            )}
            {jsxLinkEdit && !readOnly && (
                <LinkDialog
                    initial={jsxLinkEdit.edit.initial}
                    controls={attributeControls}
                    onClose={closeAttributes}
                    onApply={(attributes) => {
                        const { edit, source } = jsxLinkEdit;
                        const opening = edit.replacement(attributes);
                        applyOpening(
                            jsxLinkEdit,
                            source.slice(0, edit.from) + opening + source.slice(edit.to),
                            opening,
                        );
                    }}
                />
            )}
            {error && (
                <EditorErrorDialog
                    title="Не удалось применить правку"
                    message={error}
                    onClose={dismissError}
                    closeButton={attributeControls?.closeButton?.(dismissError)}
                />
            )}
            <EditorContent
                data-mdx-visual-viewport=""
                editor={editor}
                onLoadCapture={settleImagePreview}
                onErrorCapture={settleImagePreview}
                onKeyDownCapture={(event) => {
                    if (!editor?.isEditable || !(event.target instanceof Element)) return;

                    if (
                        event.key === 'e' &&
                        !event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing &&
                        !event.defaultPrevented &&
                        event.target.closest('.tiptap') &&
                        !event.target.closest('[contenteditable="false"]') &&
                        selectedCode(editor.state).trim()
                    ) {
                        event.preventDefault();
                        event.stopPropagation();
                        insertCode();

                        return;
                    }

                    if (!event.target.matches('[data-mdx-leaf-card][tabindex]')) return;

                    if ((event.key === 'Enter' || event.key === ' ') && !event.defaultPrevented) {
                        event.preventDefault();
                        event.stopPropagation();
                        openComponentSettings(event.target);
                    }
                }}
                onClickCapture={(event) => {
                    if (!(event.target instanceof Element)) return;
                    const editComment = event.target.closest('[data-mdx-comment-edit]');

                    if (editComment && editor?.isEditable) {
                        event.preventDefault();
                        const comment = editComment.closest('[data-mdx-comment]');

                        if (comment) {
                            const at = editor.view.posAtDOM(comment, 0);
                            const position = [at, at - 1].find(
                                (pos) => pos >= 0 && editor.state.doc.nodeAt(pos)?.attrs.label === 'Комментарий MDX',
                            );
                            const node = position === undefined ? null : editor.state.doc.nodeAt(position);

                            if (node && position !== undefined) {
                                setCommentEdit({ position, raw: node.attrs.raw, sourceId: node.attrs.sourceId });
                            }
                        }

                        return;
                    }
                    const anchor = event.target.closest('a[href]');
                    const jsx = event.target.closest('[data-mdx-jsx-link] > [data-mdx-component-content]');

                    if ((!anchor || !event.currentTarget.contains(anchor)) && !jsx) return;
                    event.preventDefault();

                    if (!event.ctrlKey && !event.metaKey) return;

                    event.stopPropagation();
                    let href = anchor?.getAttribute('href');

                    if (!href && jsx && editor) {
                        const position = editor.view.posAtDOM(jsx, 0);
                        const resolved = editor.state.doc.resolve(position);

                        for (let { depth } = resolved; depth > 0; depth -= 1) {
                            const node = resolved.node(depth);

                            if (node.attrs.name === 'a') {
                                const opening = componentOpening(node);

                                if (opening) href = session.linkHref(opening);
                                break;
                            }
                        }
                    }

                    if (href && isAllowedLink(href)) window.open(href, '_blank', 'noopener,noreferrer');
                }}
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
                        updateImagePreview(image);

                        return;
                    }

                    if (!editor?.isEditable) return;
                    const leafCard = event.target.closest('[data-mdx-leaf-card]');

                    if (leafCard) {
                        event.preventDefault();
                        openComponentSettings(leafCard);

                        return;
                    }
                    const addChild = event.target.closest('[data-mdx-add-child]');

                    if (addChild) {
                        event.preventDefault();
                        const card = addChild.closest('[data-mdx-component-card]');

                        if (!card || !selectVisualNode(editor, card)) return;
                        const { selection } = editor.state;

                        if (!(selection instanceof NodeSelection)) return;
                        try {
                            session.addComponentChild(selection.node.attrs.sourceId, editor.getJSON(), (node) => {
                                const component = editor.state.schema.nodeFromJSON(node);
                                const transaction = editor.state.tr.replaceSelectionWith(component);
                                transaction.setSelection(
                                    TextSelection.near(transaction.doc.resolve(selection.from + 1)),
                                );
                                session.serialize(transaction.doc.toJSON());
                                editor.view.dispatch(closeHistory(transaction));
                            });
                            editor.view.focus();
                        } catch (failure) {
                            setError(failure instanceof Error ? failure.message : 'Не удалось добавить потомка.');
                        }

                        return;
                    }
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
                    const card = event.target.closest('[data-mdx-component-card]:not([data-mdx-component])');

                    if (card && !card.hasAttribute('data-mdx-image-card')) {
                        openComponentSettings(card);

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
                                            onClick={() => {
                                                if (editor.state.doc === diagnosticDocument) {
                                                    revealVisualDiagnostic(editor, target);
                                                }
                                            }}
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
    validateAttributeCandidate,
    onApplyAttributeSource,
    renderHeadingSelect,
    attributeControls,
    attributeLanguage,
    components,
    componentsLoading,
    fragments,
    fragmentInsertion,
    fragmentPositionReader,
    renderFragmentAction,
    onFragmentHandled,
    renderErrors,
    renderErrorsCurrent,
    initialCursor,
    cursorReader,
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
                <FragmentAction.Provider value={renderFragmentAction}>
                    <VisualDocument
                        name={name}
                        labelId={labelId}
                        session={loaded.session}
                        readOnly={readOnly}
                        renderHeadingSelect={renderHeadingSelect}
                        attributeControls={attributeControls}
                        attributeLanguage={attributeLanguage}
                        components={components}
                        componentsLoading={componentsLoading}
                        sourceValue={value}
                        initialCursor={initialCursor}
                        cursorReader={cursorReader}
                        renderErrors={renderErrors}
                        renderErrorsCurrent={renderErrorsCurrent}
                        fragmentInsertion={fragmentInsertion}
                        fragmentPositionReader={fragmentPositionReader}
                        onFragmentHandled={onFragmentHandled}
                        validateAttributeCandidate={validateAttributeCandidate}
                        onApplyAttributeSource={onApplyAttributeSource}
                        onChange={(source) => {
                            if (source === (lastEmitted.current ?? loaded.source)) return;
                            lastEmitted.current = source;
                            onChange(source);
                        }}
                    />
                </FragmentAction.Provider>
            ) : (
                <S.Status role="status">Открываем визуальный режим…</S.Status>
            )}
        </S.Surface>
    );
}
