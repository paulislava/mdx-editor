import { Extension, Mark, Node, type Extensions } from '@tiptap/core';
import { Code } from '@tiptap/extension-code';
import { StarterKit } from '@tiptap/starter-kit';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { DOMSerializer, type DOMOutputSpec, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet, type NodeViewConstructor } from '@tiptap/pm/view';

import { commentIconPath } from '../Editor/commentIcon';

import { mdxCommentBody, updateComponentCommentLabels, visitComponentCommentLabels } from './componentLabels';

const source = Extension.create({
    name: 'mdxSourceRanges',
    addGlobalAttributes() {
        return [
            {
                // A document attribute follows the clear operation through Undo and Redo.
                types: ['doc'],
                attributes: { mdxCleared: { default: false, rendered: false } },
            },
            {
                types: [
                    'paragraph',
                    'heading',
                    'bulletList',
                    'orderedList',
                    'listItem',
                    'blockquote',
                    'codeBlock',
                    'horizontalRule',
                    'table',
                    'tableRow',
                    'tableHeader',
                    'tableCell',
                    'mdxComponent',
                    'mdxInlineComponent',
                    'mdxBlock',
                    'mdxFragment',
                    'mdxInline',
                    'image',
                ],
                attributes: {
                    sourceId: { default: null, rendered: false },
                },
            },
            {
                types: ['bulletList', 'orderedList', 'listItem'],
                attributes: { spread: { default: false, rendered: false } },
            },
            {
                types: ['listItem'],
                attributes: { checked: { default: null, rendered: false } },
            },
            {
                types: ['codeBlock'],
                attributes: { meta: { default: null, rendered: false } },
            },
        ];
    },
});

const sourceSpan = Mark.create({
    name: 'mdxSource',
    addAttributes: () => ({ id: { default: null, rendered: false } }),
    renderHTML: () => ['span', 0],
});

export const inlineHeadingFontSizes = ['2em', '1.65em', '1.4em', '1.25em', '1.1em', '1em'];

const inlineHeading = Mark.create({
    name: 'mdxInlineHeading',
    addAttributes: () => ({ level: { default: 1, rendered: false } }),
    renderHTML: ({ mark }) => [
        'span',
        {
            role: 'heading',
            'aria-level': mark.attrs.level,
            'data-mdx-inline-heading': mark.attrs.level,
            style: `font-size:${inlineHeadingFontSizes[mark.attrs.level - 1]};font-weight:bold`,
        },
        0,
    ],
});

function hiddenLabelComments(doc: ProseMirrorNode) {
    const decorations: Decoration[] = [];
    visitComponentCommentLabels(doc, (_node, _position, comment) => {
        if (comment) decorations.push(Decoration.node(comment.start, comment.end, { hidden: '' }));
    });

    return DecorationSet.create(doc, decorations);
}

const componentCommentLabels = Extension.create({
    name: 'mdxComponentCommentLabels',
    addGlobalAttributes() {
        return [
            {
                types: ['mdxComponent', 'mdxInlineComponent', 'mdxBlock', 'mdxInline'],
                attributes: { commentLabel: { default: null, rendered: false } },
            },
            {
                types: ['mdxBlock'],
                attributes: { commentSeparated: { default: false, rendered: false } },
            },
        ];
    },
    addProseMirrorPlugins() {
        const labels = new Plugin<DecorationSet>({
            state: {
                init: (_config, state) => hiddenLabelComments(state.doc),
                apply: (transaction, decorations) =>
                    transaction.docChanged ? hiddenLabelComments(transaction.doc) : decorations,
            },
            props: {
                decorations(state) {
                    const decorations = labels.getState(state);

                    if (!decorations || !(state.selection instanceof NodeSelection)) return decorations;
                    const { from, to } = state.selection;
                    // Reveal a labelled comment while it is selected through the editor controls.
                    const selected = decorations.find(from, to).filter((span) => span.from === from && span.to === to);

                    return selected.length ? decorations.remove(selected) : decorations;
                },
            },
            appendTransaction(transactions, _previous, state) {
                if (!transactions.some((transaction) => transaction.docChanged)) return null;
                const transaction = state.tr;
                updateComponentCommentLabels(transaction);

                return transaction.docChanged
                    ? transaction.setMeta('addToHistory', false).setMeta('skipTrailingNode', true)
                    : null;
            },
        });

        return [labels];
    },
});

const headingAnnotation = Node.create({
    name: 'mdxHeadingAnnotation',
    inline: true,
    group: 'inline',
    atom: true,
    addAttributes: () => ({ raw: { default: '', rendered: false } }),
    renderHTML: ({ node }) => ['span', { 'data-mdx-annotation': '', contenteditable: 'false' }, node.attrs.raw],
});

const attributePlural = new Intl.PluralRules('ru');

function componentTitle(name: string, count: number) {
    if (!count) return name;
    const forms: Record<string, string> = { one: 'атрибут', few: 'атрибута', many: 'атрибутов' };

    return `${name} · ${count} ${forms[attributePlural.select(count)] ?? 'атрибутов'}`;
}

function componentCaption(name: string, { displayLabel, commentLabel }: Record<string, unknown>) {
    return commentLabel ? `${name} · ${commentLabel}` : String(displayLabel || name);
}

const componentSeparator: DOMOutputSpec = [
    'span',
    { 'data-mdx-component-separator': '', 'aria-hidden': 'true' },
    ' · ',
];

function plainAttributeCount(count: number): DOMOutputSpec {
    return ['span', { 'data-mdx-attribute-count': '', contenteditable: 'false' }, String(count)];
}

function componentSettings(name: string, count: number): DOMOutputSpec {
    const label = `Настройки компонента ${name}`;

    return [
        'button',
        {
            'data-mdx-component-settings': '',
            'data-mdx-attribute-count': '',
            'aria-label': label,
            title: label,
            type: 'button',
            contenteditable: 'false',
        },
        String(count),
    ];
}

export function jsxHeadingLevel(name: unknown) {
    return typeof name === 'string' && /^h[1-6]$/.test(name) ? Number(name[1]) : undefined;
}

function component(inline: boolean) {
    return Node.create({
        name: inline ? 'mdxInlineComponent' : 'mdxComponent',
        group: inline ? 'inline' : 'block',
        inline,
        content: inline ? 'inline*' : 'block*',
        defining: true,
        isolating: true,
        addAttributes: () => ({
            name: { default: '', rendered: false },
            displayLabel: { default: null, rendered: false },
            opening: { default: '', rendered: false },
            closing: { default: '', rendered: false },
            componentCard: { default: false, rendered: false },
            leafComponent: { default: false, rendered: false },
            attributeCount: { default: 0, rendered: false },
        }),
        addProseMirrorPlugins() {
            const nodeView: NodeViewConstructor = (node, view, getPos) => {
                const tag = inline ? 'span' : 'div';
                const dom = document.createElement(tag);
                const button = document.createElement('button');
                const header = document.createElement('span');
                const settings = DOMSerializer.renderSpec(
                    document,
                    componentSettings(componentCaption(node.attrs.name || '…', node.attrs), node.attrs.attributeCount),
                ).dom;
                const count = DOMSerializer.renderSpec(document, plainAttributeCount(node.attrs.attributeCount)).dom;
                const separator = DOMSerializer.renderSpec(document, componentSeparator).dom;
                const text = document.createTextNode('');
                const caret = document.createTextNode('');
                const contentDOM = document.createElement(tag);
                dom.dataset.mdxComponent = '';
                button.dataset.mdxComponentLabel = '';
                button.type = 'button';
                button.contentEditable = 'false';
                button.append(text, caret);
                button.style.cursor = 'pointer';
                contentDOM.dataset.mdxComponentContent = '';
                header.dataset.mdxComponentHeader = '';
                header.contentEditable = 'false';
                header.append(button);
                dom.append(header, contentDOM);
                let currentNode = node;
                let expanded = true;
                const render = () => {
                    const name = currentNode.attrs.name || '…';
                    const headingLevel = jsxHeadingLevel(name);

                    if (headingLevel) {
                        contentDOM.setAttribute('role', 'heading');
                        contentDOM.setAttribute('aria-level', String(headingLevel));
                    } else {
                        contentDOM.removeAttribute('role');
                        contentDOM.removeAttribute('aria-level');
                    }
                    const card = currentNode.attrs.componentCard;
                    const leaf = card && currentNode.attrs.leafComponent;
                    const label = componentCaption(name, currentNode.attrs);
                    const action = expanded ? 'Свернуть' : 'Развернуть';

                    if (card) dom.dataset.mdxComponentCard = '';
                    else delete dom.dataset.mdxComponentCard;
                    dom.toggleAttribute('data-mdx-leaf-card', leaf);
                    dom.toggleAttribute('data-mdx-inline-link', inline && name === 'a');
                    dom.toggleAttribute('data-mdx-jsx-link', name === 'a');
                    dom.toggleAttribute('data-mdx-collapsed', !card && !expanded);

                    if (inline) {
                        let multiline = /[\r\n]/.test(currentNode.textContent);
                        currentNode.descendants((child) => {
                            if (child.type.name === 'hardBreak') multiline = true;

                            return !multiline;
                        });
                        dom.toggleAttribute('data-mdx-multiline', multiline);
                    }
                    const attributeCount = currentNode.attrs.attributeCount as number;
                    text.data = label;
                    settings.textContent = String(attributeCount);
                    count.textContent = String(attributeCount);
                    settings.setAttribute('aria-label', `Настройки компонента ${label}`);
                    settings.setAttribute('title', `Настройки компонента ${label}`);
                    caret.data = card ? '' : ` ${expanded ? '▾' : '▸'}`;
                    const attributeControl = leaf ? count : settings;

                    if (card) {
                        if (!separator.parentNode) header.append(separator);
                        button.removeAttribute('aria-expanded');
                        button.removeAttribute('aria-description');
                        const actionLabel = leaf ? 'Настройки компонента' : 'Выбрать компонент';
                        button.setAttribute('aria-label', `${actionLabel} ${label}`);
                        button.title = `${actionLabel} ${label}`;
                    } else {
                        separator.parentNode?.removeChild(separator);
                        button.setAttribute('aria-expanded', String(expanded));
                        button.setAttribute('aria-label', `${action} ${label}`);
                        const hint = 'Двойной щелчок открывает атрибуты';
                        button.setAttribute(
                            'aria-description',
                            attributeCount ? `${componentTitle(label, attributeCount)}. ${hint}` : hint,
                        );
                        button.title = hint;
                    }

                    if (attributeControl.parentNode !== header) {
                        (leaf ? settings : count).remove();
                        header.append(attributeControl);
                    } else if (card && separator.nextSibling !== attributeControl) {
                        header.insertBefore(separator, attributeControl);
                    }
                    contentDOM.hidden = card || !expanded;
                };
                button.addEventListener('click', () => {
                    if (currentNode.attrs.componentCard) {
                        const pos = getPos();

                        if (typeof pos === 'number') {
                            view.dispatch(
                                view.state.tr
                                    .setSelection(NodeSelection.create(view.state.doc, pos))
                                    .setMeta('skipTrailingNode', true)
                                    .setMeta('addToHistory', false),
                            );
                        }
                        view.focus();

                        return;
                    }

                    if (expanded) {
                        const pos = getPos();
                        const { selection, doc } = view.state;

                        if (
                            typeof pos === 'number' &&
                            selection.to > pos &&
                            selection.from < pos + currentNode.nodeSize
                        ) {
                            const target = Math.min(pos + currentNode.nodeSize, doc.content.size);
                            const next = TextSelection.near(doc.resolve(target));
                            const safe =
                                next.from > pos && next.to < pos + currentNode.nodeSize
                                    ? NodeSelection.create(doc, pos)
                                    : next;
                            view.dispatch(
                                view.state.tr
                                    .setSelection(safe)
                                    .setMeta('skipTrailingNode', true)
                                    .setMeta('addToHistory', false),
                            );
                        }
                    }
                    expanded = !expanded;
                    render();
                });
                render();

                return {
                    dom,
                    contentDOM,
                    update(updatedNode) {
                        if (updatedNode.type !== currentNode.type) return false;
                        currentNode = updatedNode;
                        render();

                        return true;
                    },
                    stopEvent: (event) => header.contains(event.target as globalThis.Node),
                    ignoreMutation: (mutation) =>
                        mutation.target === header ||
                        header.contains(mutation.target) ||
                        (mutation.type === 'attributes' &&
                            ((mutation.target === contentDOM &&
                                ['hidden', 'role', 'aria-level'].includes(mutation.attributeName ?? '')) ||
                                (mutation.target === dom &&
                                    [
                                        'data-mdx-collapsed',
                                        'data-mdx-multiline',
                                        'data-mdx-component-card',
                                        'data-mdx-leaf-card',
                                        'data-mdx-inline-link',
                                        'data-mdx-jsx-link',
                                    ].includes(mutation.attributeName ?? '')))),
                };
            };

            return [new Plugin({ props: { nodeViews: { [this.name]: nodeView } } })];
        },
        renderHTML: ({ node }) => {
            const tag = inline ? 'span' : 'div';

            return [
                tag,
                { 'data-mdx-component': '' },
                [
                    tag,
                    { 'data-mdx-component-label': '', contenteditable: 'false' },
                    componentTitle(componentCaption(node.attrs.name || '…', node.attrs), node.attrs.attributeCount),
                ],
                [tag, { 'data-mdx-component-content': '' }, 0],
            ];
        },
    });
}

function imageSource(value: string): string | undefined {
    const address = value.trim();

    // Reject ASCII control characters before the browser interprets the URL.
    // eslint-disable-next-line no-control-regex
    if (!address || /[\u0000-\u0020\u007f]/.test(address)) return undefined;

    return /^(?:https?:|[^:/?#]*[/?#]|[^:/?#]+$)/i.test(address) ? address : undefined;
}

function opaque(inline: boolean) {
    return Node.create({
        name: inline ? 'mdxInline' : 'mdxBlock',
        group: inline ? 'inline' : 'block',
        inline,
        atom: true,
        isolating: true,
        addNodeView() {
            return ({ node, editor }) => {
                if (node.attrs.label !== 'Комментарий MDX') return null;
                const dom = DOMSerializer.fromSchema(editor.view.state.schema).serializeNode(node) as HTMLElement;
                const text = dom.querySelector<HTMLElement>('[data-mdx-comment-text]');
                const button = dom.querySelector<HTMLButtonElement>('[data-mdx-comment-toggle]');
                const measure = () => {
                    if (!text || !button) return;
                    const expanded = dom.dataset.expanded === 'true';
                    const style = getComputedStyle(text);
                    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4 || 16;
                    button.hidden = !(
                        text.scrollHeight > lineHeight * 2 + 1 ||
                        (text.textContent?.split('\n').length ?? 0) > 2 ||
                        expanded
                    );
                };
                button?.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const expanded = dom.dataset.expanded !== 'true';
                    dom.dataset.expanded = String(expanded);
                    button.setAttribute('aria-expanded', String(expanded));
                    const label = expanded ? 'Свернуть комментарий' : 'Развернуть комментарий';
                    button.setAttribute('aria-label', label);
                    button.title = label;
                    measure();
                });
                const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);

                if (text) observer?.observe(text);
                measure();

                return {
                    dom,
                    ignoreMutation: () => true,
                    stopEvent: (event: Event) => event.target instanceof Element && !!button?.contains(event.target),
                    selectNode: () => dom.classList.add('ProseMirror-selectednode'),
                    deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
                    destroy: () => observer?.disconnect(),
                };
            };
        },
        addAttributes: () => ({
            raw: { default: '', rendered: false },
            label: { default: 'MDX', rendered: false },
            displayLabel: { default: null, rendered: false },
            componentCard: { default: false, rendered: false },
            canHaveChildren: { default: false, rendered: false },
            leafComponent: { default: false, rendered: false },
            attributeCount: { default: 0, rendered: false },
            imagePreview: { default: null, rendered: false },
        }),
        renderHTML: ({ node }) => {
            const { label: nodeLabel, raw } = node.attrs;
            const title = nodeLabel === 'Комментарий MDX' ? 'Этот комментарий не отображается на сайте' : raw;
            const attrs = { 'data-mdx-opaque': '', contenteditable: 'false', title };

            if (nodeLabel === 'Комментарий MDX') {
                const body = mdxCommentBody(raw)?.trim() ?? '';
                const icon: DOMOutputSpec = [
                    'http://www.w3.org/2000/svg svg',
                    { viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none', 'aria-hidden': 'true' },
                    [
                        'http://www.w3.org/2000/svg path',
                        {
                            d: commentIconPath,
                            stroke: 'currentColor',
                            'stroke-width': '1.75',
                            'stroke-linecap': 'round',
                            'stroke-linejoin': 'round',
                        },
                    ],
                ];

                return [
                    inline ? 'span' : 'div',
                    { ...attrs, 'data-mdx-comment': '', 'data-expanded': 'false' },
                    icon,
                    ['span', { 'data-mdx-comment-text': '' }, body],

                    [
                        'button',
                        {
                            type: 'button',
                            'data-mdx-comment-toggle': '',
                            'aria-expanded': 'false',
                            'aria-label': 'Развернуть комментарий',
                            title: 'Развернуть комментарий',
                            hidden: '',
                        },
                        [
                            'http://www.w3.org/2000/svg svg',
                            { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', 'aria-hidden': 'true' },
                            [
                                'http://www.w3.org/2000/svg path',
                                {
                                    d: 'm6 9 6 6 6-6',
                                    stroke: 'currentColor',
                                    'stroke-width': 2,
                                    'stroke-linecap': 'round',
                                    'stroke-linejoin': 'round',
                                },
                            ],
                        ],
                    ],
                    [
                        'button',
                        {
                            type: 'button',
                            'data-mdx-comment-edit': '',
                            'aria-label': 'Редактировать комментарий',
                            title: 'Редактировать комментарий',
                        },
                        [
                            'http://www.w3.org/2000/svg svg',
                            { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', 'aria-hidden': 'true' },
                            [
                                'http://www.w3.org/2000/svg path',
                                {
                                    d: 'M4 20h4L19 9l-4-4L4 16v4z M13 7l4 4',
                                    stroke: 'currentColor',
                                    'stroke-width': 2,
                                    'stroke-linecap': 'round',
                                    'stroke-linejoin': 'round',
                                },
                            ],
                        ],
                    ],
                ];
            }

            if (!node.attrs.componentCard) return [inline ? 'span' : 'div', attrs, node.attrs.label];

            const label = componentCaption(node.attrs.label, node.attrs);
            const { leafComponent, attributeCount } = node.attrs;
            const src = node.attrs.imagePreview && imageSource(node.attrs.imagePreview.src);
            const card = {
                'data-mdx-opaque': '',
                contenteditable: 'false',
                'data-mdx-component-card': '',
                ...(leafComponent && {
                    'data-mdx-leaf-card': '',
                    role: src ? 'group' : 'button',
                    tabindex: '0',
                    'aria-label': `Настройки компонента ${label}`,
                }),
            };
            const attributeControl = leafComponent
                ? plainAttributeCount(attributeCount)
                : componentSettings(label, attributeCount);

            if (src) {
                return [
                    inline ? 'span' : 'div',
                    { ...card, 'data-mdx-image-card': '' },
                    [
                        'span',
                        { 'data-mdx-image-header': '' },
                        ['button', { type: 'button', 'data-mdx-image-toggle': '', 'aria-expanded': 'false' }, label],
                        ...(leafComponent ? [componentSeparator, attributeControl] : [attributeControl]),
                    ],
                    [
                        'img',
                        {
                            'data-mdx-image-src': src,
                            hidden: '',
                            alt: node.attrs.imagePreview.alt,
                            draggable: 'false',
                            style: ['width', 'height']
                                .map((key) => {
                                    const value = node.attrs.imagePreview[key];

                                    return value
                                        ? `${key}: ${/^\d+(?:\.\d+)?$/.test(value) ? `${value}px` : value}`
                                        : '';
                                })
                                .filter(Boolean)
                                .join('; '),
                        },
                    ],
                    ['span', { hidden: '', role: 'status', 'data-mdx-image-loading': '' }, 'Загрузка изображения…'],
                    ['span', { hidden: '', 'data-mdx-image-size': node.attrs.imagePreview.size ?? '' }],
                ];
            }

            return [
                inline ? 'span' : 'div',
                card,
                [inline ? 'span' : 'div', { 'data-mdx-component-card-label': '' }, label],
                componentSeparator,
                attributeControl,
                ...(node.attrs.canHaveChildren
                    ? [
                          [
                              'button',
                              {
                                  type: 'button',
                                  'data-mdx-add-child': '',
                                  'aria-label': 'Добавить потомка',
                                  title: 'Добавить потомка',
                              },
                              '+',
                          ] as DOMOutputSpec,
                      ]
                    : []),
            ];
        },
    });
}

const fragment = Node.create({
    name: 'mdxFragment',
    group: 'block',
    atom: true,
    isolating: true,
    addAttributes: () => ({
        title: { default: '', rendered: false },
        raw: { default: '', rendered: false },
        fragmentId: { default: null, rendered: false },
    }),
    renderHTML: ({ node }) => [
        'div',
        { 'data-mdx-fragment': '', 'data-mdx-fragment-id': node.attrs.fragmentId, contenteditable: 'false' },
        `Фрагмент: ${node.attrs.title}`,
    ],
});

const image = Node.create({
    name: 'image',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes: () => ({
        src: { default: '', rendered: false },
        alt: { default: '', rendered: false },
        title: { default: null, rendered: false },
        raw: { default: null, rendered: false },
    }),
    parseHTML: () => [
        {
            tag: 'img[src]',
            getAttrs: (element) => ({
                src: element.getAttribute('src'),
                alt: element.getAttribute('alt') || '',
                title: element.getAttribute('title'),
            }),
        },
    ],
    renderHTML: ({ node }) => [
        'img',
        {
            src: imageSource(node.attrs.src),
            alt: node.attrs.alt,
            title: node.attrs.title,
            draggable: 'false',
        },
    ],
});

const table = Node.create({
    name: 'table',
    group: 'block',
    content: 'tableRow+',
    isolating: true,
    addAttributes: () => ({ align: { default: [], rendered: false } }),
    parseHTML: () => [{ tag: 'table' }],
    renderHTML: () => ['table', ['tbody', 0]],
});

const tableRow = Node.create({
    name: 'tableRow',
    content: '(tableHeader|tableCell)+',
    parseHTML: () => [{ tag: 'tr' }],
    renderHTML: () => ['tr', 0],
});

function cell(header: boolean) {
    const tag = header ? 'th' : 'td';

    return Node.create({
        name: header ? 'tableHeader' : 'tableCell',
        content: 'inline*',
        isolating: true,
        parseHTML: () => [{ tag }],
        renderHTML: () => [tag, 0],
    });
}

const isolatedHardBreak = Extension.create({
    name: 'mdxIsolatedHardBreak',
    addKeyboardShortcuts() {
        return {
            'Shift-Enter': () => {
                const { $from, $to } = this.editor.state.selection;
                const { parent } = $from;

                if (!parent.type.spec.isolating || !parent.inlineContent || !$from.sameParent($to)) return false;

                return this.editor.commands.insertContent({ type: 'hardBreak' });
            },
        };
    },
});

const parentOutlines = Extension.create({
    name: 'mdxParentOutlines',
    addProseMirrorPlugins() {
        const hues = [248, 198, 154, 36, 328, 278];

        return [
            new Plugin({
                props: {
                    decorations({ doc, selection }) {
                        const { $from, to } = selection;
                        const result: Decoration[] = [];
                        const isComponent = (node: typeof doc) =>
                            node.type.name === 'mdxComponent' || node.type.name === 'mdxInlineComponent';
                        let needsCurrent = !(selection instanceof NodeSelection);
                        let parentLevel = 0;

                        if (selection instanceof NodeSelection && isComponent(selection.node)) {
                            result.push(
                                Decoration.node(selection.from, selection.to, { 'data-mdx-active-component': '' }),
                            );
                        }

                        for (let depth = $from.sharedDepth(to); depth > 0; depth -= 1) {
                            const node = $from.node(depth);

                            if (isComponent(node)) {
                                const start = $from.before(depth);
                                const attrs: Record<string, string> = needsCurrent
                                    ? { 'data-mdx-active-component': '' }
                                    : {
                                          'data-mdx-parent-level': String(parentLevel + 1),
                                          style: `--mdx-parent-hue: ${hues[parentLevel % hues.length]}`,
                                      };

                                result.push(Decoration.node(start, start + node.nodeSize, attrs));

                                if (!needsCurrent) parentLevel += 1;
                                needsCurrent = false;
                            }
                        }

                        return DecorationSet.create(doc, result);
                    },
                },
            }),
        ];
    },
});

export const visualExtensions: Extensions = [
    StarterKit.configure({
        code: false,
        link: { openOnClick: false, autolink: false, linkOnPaste: false, HTMLAttributes: { target: null, rel: null } },
    }),
    isolatedHardBreak,
    Code.extend({ excludes: '' }),
    source,
    sourceSpan,
    inlineHeading,
    componentCommentLabels,
    parentOutlines,
    headingAnnotation,
    component(false),
    component(true),
    opaque(false),
    opaque(true),
    fragment,
    image,
    table,
    tableRow,
    cell(true),
    cell(false),
];
