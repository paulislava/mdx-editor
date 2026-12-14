import { Extension, Mark, Node, type Extensions } from '@tiptap/core';
import { Code } from '@tiptap/extension-code';
import { StarterKit } from '@tiptap/starter-kit';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { DOMSerializer } from '@tiptap/pm/model';
import type { NodeViewConstructor } from '@tiptap/pm/view';

const source = Extension.create({
    name: 'mdxSourceRanges',
    addGlobalAttributes() {
        return [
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

const headingAnnotation = Node.create({
    name: 'mdxHeadingAnnotation',
    inline: true,
    group: 'inline',
    atom: true,
    addAttributes: () => ({ raw: { default: '', rendered: false } }),
    renderHTML: ({ node }) => ['span', { 'data-mdx-annotation': '', contenteditable: 'false' }, node.attrs.raw],
});

type AttributeRow = { name: string; value: string | boolean };

function attributeTable(rows: AttributeRow[], inline: boolean): [string, ...any[]] {
    const table = inline ? 'span' : 'table';
    const row = inline ? 'span' : 'tr';
    const cell = inline ? 'span' : 'td';
    const children = rows.map(({ name, value }) => [
        row,
        { 'data-mdx-attribute-row': '', ...(inline ? { role: 'row' } : {}) },
        [cell, { 'data-mdx-attribute-name': '', ...(inline ? { role: 'cell' } : {}) }, name],
        [
            cell,
            { 'data-mdx-attribute-value': '', ...(inline ? { role: 'cell' } : {}) },
            typeof value === 'boolean'
                ? [
                      'span',
                      { 'data-mdx-boolean': String(value), 'data-mdx-boolean-label': name },
                      [
                          'input',
                          { type: 'checkbox', disabled: '', 'aria-label': name, ...(value ? { checked: '' } : {}) },
                      ],
                  ]
                : value,
        ],
    ]);

    return [
        table,
        { 'data-mdx-attribute-table': '', ...(inline ? { role: 'table' } : {}) },
        ...(inline ? children : [['tbody', ...children]]),
    ];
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
            attributeRows: { default: [], rendered: false },
        }),
        addProseMirrorPlugins() {
            const nodeView: NodeViewConstructor = (node, view, getPos) => {
                const tag = inline ? 'span' : 'div';
                const dom = document.createElement(tag);
                const button = document.createElement('button');
                const text = document.createTextNode('');
                const count = document.createElement('span');
                const caret = document.createTextNode('');
                const contentDOM = document.createElement(tag);
                const attributesDOM = document.createElement(tag);
                attributesDOM.contentEditable = 'false';
                dom.dataset.mdxComponent = '';
                button.dataset.mdxComponentLabel = '';
                button.type = 'button';
                button.contentEditable = 'false';
                count.dataset.mdxAttributeCount = '';
                count.setAttribute('aria-hidden', 'true');
                button.append(text, count, caret);
                button.style.cursor = 'pointer';
                contentDOM.dataset.mdxComponentContent = '';
                dom.append(button, contentDOM, attributesDOM);
                let currentNode = node;
                let expanded = true;
                const render = () => {
                    const name = currentNode.attrs.name || '…';
                    const description = currentNode.attrs.displayLabel;
                    const card = currentNode.attrs.componentCard;
                    const label = description || (card ? name : `<${name}>`);
                    const accessibleName = description || name;
                    const action = expanded ? 'Свернуть' : 'Развернуть';

                    if (card) dom.dataset.mdxComponentCard = '';
                    else delete dom.dataset.mdxComponentCard;
                    const rows = currentNode.attrs.attributeRows as AttributeRow[];
                    text.data = card ? label : `${label} `;
                    count.hidden = card;
                    count.textContent = card ? '' : String(rows?.length ?? 0);
                    caret.data = card ? '' : ` ${expanded ? '▾' : '▸'}`;
                    attributesDOM.replaceChildren();

                    if (card && rows?.length) {
                        const table = DOMSerializer.renderSpec(document, attributeTable(rows, inline)).dom;
                        attributesDOM.appendChild(table);
                    }

                    if (card) {
                        button.removeAttribute('aria-expanded');
                        button.removeAttribute('aria-description');
                        button.setAttribute('aria-label', `Выбрать компонент ${accessibleName}`);
                        button.title = `Выбрать компонент ${accessibleName}`;
                    } else {
                        button.setAttribute('aria-expanded', String(expanded));
                        button.setAttribute('aria-label', `${action} ${accessibleName}`);
                        button.setAttribute(
                            'aria-description',
                            `Атрибутов: ${rows?.length ?? 0}. Двойной щелчок открывает атрибуты.`,
                        );
                        button.title = `Атрибутов: ${rows?.length ?? 0}. Двойной щелчок открывает атрибуты.`;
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
                    stopEvent: (event) => button.contains(event.target as globalThis.Node),
                    ignoreMutation: (mutation) =>
                        mutation.target === attributesDOM ||
                        attributesDOM.contains(mutation.target) ||
                        mutation.target === button ||
                        button.contains(mutation.target) ||
                        (mutation.type === 'attributes' &&
                            mutation.target === contentDOM &&
                            mutation.attributeName === 'hidden'),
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
                    node.attrs.displayLabel || `<${node.attrs.name || '…'}>`,
                ],
                [tag, { 'data-mdx-component-content': '' }, 0],
            ];
        },
    });
}

function opaque(inline: boolean) {
    return Node.create({
        name: inline ? 'mdxInline' : 'mdxBlock',
        group: inline ? 'inline' : 'block',
        inline,
        atom: true,
        isolating: true,
        addAttributes: () => ({
            raw: { default: '', rendered: false },
            label: { default: 'MDX', rendered: false },
            displayLabel: { default: null, rendered: false },
            componentCard: { default: false, rendered: false },
            attributeRows: { default: [], rendered: false },
        }),
        renderHTML: ({ node }) => {
            const attrs = { 'data-mdx-opaque': '', contenteditable: 'false', title: node.attrs.raw };

            if (!node.attrs.componentCard) return [inline ? 'span' : 'div', attrs, node.attrs.label];
            const rows = node.attrs.attributeRows as AttributeRow[];
            const table = rows?.length ? attributeTable(rows, inline) : undefined;

            return [
                inline ? 'span' : 'div',
                { ...attrs, 'data-mdx-component-card': '' },
                [
                    inline ? 'span' : 'div',
                    { 'data-mdx-component-card-label': '' },
                    node.attrs.displayLabel || node.attrs.label,
                ],
                ...(table ? [table] : []),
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

function imageSource(value: string): string | undefined {
    const address = value.trim();

    // Reject ASCII control characters before the browser interprets the URL.
    // eslint-disable-next-line no-control-regex
    if (!address || /[\u0000-\u0020\u007f]/.test(address)) return undefined;

    return /^(?:https?:|[^:/?#]*[/?#]|[^:/?#]+$)/i.test(address) ? address : undefined;
}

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

export const visualExtensions: Extensions = [
    StarterKit.configure({ code: false, link: { openOnClick: false, autolink: false, linkOnPaste: false } }),
    isolatedHardBreak,
    Code.extend({ excludes: '' }),
    source,
    sourceSpan,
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
