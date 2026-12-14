import { Extension, Mark, Node, type Extensions } from '@tiptap/core';
import { Code } from '@tiptap/extension-code';
import { StarterKit } from '@tiptap/starter-kit';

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
            opening: { default: '', rendered: false },
            closing: { default: '', rendered: false },
        }),
        renderHTML: ({ node }) => {
            const tag = inline ? 'span' : 'div';

            return [
                tag,
                { 'data-mdx-component': '' },
                [tag, { 'data-mdx-component-label': '', contenteditable: 'false' }, `<${node.attrs.name || '…'}>`],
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
        }),
        renderHTML: ({ node }) => [
            inline ? 'span' : 'div',
            {
                'data-mdx-opaque': '',
                contenteditable: 'false',
                title: node.attrs.raw,
            },
            node.attrs.label,
        ],
    });
}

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

export const visualExtensions: Extensions = [
    StarterKit.configure({ code: false, link: { openOnClick: false, autolink: false, linkOnPaste: false } }),
    Code.extend({ excludes: '' }),
    source,
    sourceSpan,
    headingAnnotation,
    component(false),
    component(true),
    opaque(false),
    opaque(true),
    image,
    table,
    tableRow,
    cell(true),
    cell(false),
];
