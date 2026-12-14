import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/react';
import type { EditorState } from '@tiptap/pm/state';

import { EditorErrorDialog } from '../Editor/EditorErrorDialog';

import { createVisualSession } from './model';
import { visualExtensions } from './extensions';
import * as S from './VisualEditor.styled';

type Session = Awaited<ReturnType<typeof createVisualSession>>;

type Props = {
    name: string;
    labelId?: string;
    value: string;
    readOnly: boolean;
    onChange(source: string): void;
    onImportError(message: string): void;
};

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
const headings: HeadingLevel[] = [1, 2, 3, 4, 5, 6];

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

function isAllowedLink(value: string) {
    const hasControl = Array.from(value).some((char) => {
        const code = char.charCodeAt(0);

        return code < 32 || code === 127;
    });

    if (!value || /[\s\\]/.test(value) || hasControl) return false;

    const protocol = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1].toLowerCase();

    return !protocol || ['http', 'https', 'mailto', 'tel'].includes(protocol);
}

function VisualToolbar({ editor, readOnly }: { editor: TiptapEditor; readOnly: boolean }) {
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

    const toggle = (label: React.ReactNode, title: string, pressed: boolean, action: () => void, blocked = false) => (
        <button
            type="button"
            aria-label={title}
            title={title}
            aria-pressed={pressed}
            disabled={readOnly || blocked}
            onMouseDown={(event) => event.preventDefault()}
            onClick={action}
        >
            {label}
        </button>
    );

    return (
        <>
            <S.Toolbar role="group" aria-label="Форматирование MDX">
                <select
                    aria-label="Стиль текста"
                    value={state.heading}
                    disabled={readOnly}
                    onChange={(event) => {
                        const level = Number(event.currentTarget.value) as HeadingLevel | 0;

                        if (level) editor.chain().focus().setHeading({ level }).run();
                        else editor.chain().focus().setParagraph().run();
                    }}
                >
                    <option value={0}>{state.heading === 0 ? '✓ ' : ''}Абзац</option>
                    {headings.map((level) => (
                        <option key={level} value={level}>
                            {state.heading === level ? '✓ ' : ''}Заголовок {level}
                        </option>
                    ))}
                </select>
                {toggle(<strong>B</strong>, 'Жирный', state.bold, () => editor.chain().focus().toggleBold().run())}
                {toggle(<em>I</em>, 'Курсив', state.italic, () => editor.chain().focus().toggleItalic().run())}
                {toggle(<u>U</u>, 'Подчёркивание', state.underline, () =>
                    editor.chain().focus().toggleUnderline().run(),
                )}
                {toggle(<s>S</s>, 'Зачёркивание', state.strike, () => editor.chain().focus().toggleStrike().run())}
                {state.jsxLink ? (
                    <button type="button" disabled title="Адрес ссылки в JSX редактируется в режиме кода">
                        Ссылка
                    </button>
                ) : (
                    toggle('Ссылка', 'Ссылка', state.link || link !== null, startLink)
                )}
                {toggle('• Список', 'Маркированный список', state.bulletList, () =>
                    editor.chain().focus().toggleBulletList().run(),
                )}
                {toggle('1. Список', 'Нумерованный список', state.orderedList, () =>
                    editor.chain().focus().toggleOrderedList().run(),
                )}
                {toggle('Цитата', 'Цитата', state.blockquote, () => editor.chain().focus().toggleBlockquote().run())}
                {toggle(
                    'Код',
                    'Строчный код',
                    state.code,
                    () => editor.chain().focus().toggleCode().run(),
                    state.protectedInline,
                )}
                {toggle(
                    'Блок кода',
                    'Блок кода',
                    state.codeBlock,
                    () => editor.chain().focus().toggleCodeBlock().run(),
                    state.protectedBlock,
                )}
                <button
                    type="button"
                    disabled={readOnly}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                        const chain = editor.chain().focus().unsetAllMarks();

                        if (state.heading || state.codeBlock) chain.setParagraph();
                        chain.run();
                    }}
                >
                    Очистить формат
                </button>
                <button
                    type="button"
                    disabled={readOnly || !state.undo}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => editor.chain().focus().undo().run()}
                >
                    Отменить
                </button>
                <button
                    type="button"
                    disabled={readOnly || !state.redo}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => editor.chain().focus().redo().run()}
                >
                    Повторить
                </button>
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
                    <button type="button" disabled={readOnly} onClick={applyLink}>
                        Применить
                    </button>
                    {state.link && (
                        <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                                const selection = editor.chain().focus().extendMarkRange('link');
                                selection.unsetLink().run();
                                setLink(null);
                            }}
                        >
                            Удалить ссылку
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => {
                            setLink(null);
                            editor.commands.focus();
                        }}
                    >
                        Закрыть
                    </button>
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
    onChange,
}: {
    name: string;
    labelId?: string;
    session: Session;
    readOnly: boolean;
    onChange(source: string): void;
}) {
    const [error, setError] = useState<string | null>(null);
    const lastContent = useRef<JSONContent>(session.content);
    const editor = useEditor(
        {
            extensions: visualExtensions,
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
                handlePaste: (_view, event) => {
                    const html = event.clipboardData?.getData('text/html');

                    if (!html) return false;
                    const clipboard = new DOMParser().parseFromString(html, 'text/html');

                    if (!clipboard.querySelector('[data-mdx-component], [data-mdx-opaque], [data-mdx-annotation]')) {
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
        editor?.setEditable(!readOnly, false);
    }, [editor, readOnly]);

    return (
        <>
            {editor && <VisualToolbar editor={editor} readOnly={readOnly} />}
            {error && (
                <EditorErrorDialog title="Не удалось применить правку" message={error} onClose={() => setError(null)} />
            )}
            <EditorContent editor={editor} />
        </>
    );
}

export function VisualEditor({ name, labelId, value, readOnly, onChange, onImportError }: Props) {
    const [loaded, setLoaded] = useState<{ source: string; session: Session } | null>(null);
    const lastEmitted = useRef<string | null>(null);

    useEffect(() => {
        if (value === lastEmitted.current) return undefined;

        let active = true;
        lastEmitted.current = null;
        createVisualSession(value).then(
            (session) => {
                if (active) setLoaded({ source: value, session });
            },
            (error: unknown) => {
                if (active) onImportError(error instanceof Error ? error.message : 'Не удалось разобрать MDX.');
            },
        );

        return () => {
            active = false;
        };
    }, [value, onImportError]);

    const ready = loaded && (loaded.source === value || lastEmitted.current === value);

    return (
        <S.Surface>
            {ready ? (
                <VisualDocument
                    name={name}
                    labelId={labelId}
                    session={loaded.session}
                    readOnly={readOnly}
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
