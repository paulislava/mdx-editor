import type { VisualMdxNode } from '../VisualEditor/model';
import { openingTagEnd } from '../VisualEditor/attributeSource';

export type LinkAttributes = {
    href: string;
    target?: string | null;
    rel?: string | null;
    title?: string | null;
};

export function isAllowedLink(value: string) {
    const hasControl = Array.from(value).some((char) => {
        const code = char.charCodeAt(0);

        return code < 32 || code === 127;
    });

    if (!value || /[\s\\]/.test(value) || hasControl) return false;
    const protocol = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1].toLowerCase();

    return !protocol || ['http', 'https', 'mailto', 'tel'].includes(protocol);
}

function escapeJsx(value: string): string {
    return value.replace(/[&"<>{}|\r\n]/g, (char) => `&#${char.charCodeAt(0)};`);
}

function serializeLinkAttributes(attributes: LinkAttributes) {
    return Object.entries(attributes)
        .filter(([, value]) => value != null && value !== '')
        .map(([key, value]) => ` ${key}="${escapeJsx(value)}"`)
        .join('');
}

export type LinkEdit = {
    initial?: LinkAttributes;
    from: number;
    to: number;
    replacement(attributes: LinkAttributes): string;
};

type JsxAttribute = NonNullable<VisualMdxNode['attributes']>[number] & {
    name?: string;
    type: string;
    value?: unknown;
};

function findLink(node: VisualMdxNode, from: number, to: number): VisualMdxNode | undefined {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;

    if (start !== undefined && end !== undefined && (from < start || to > end || from === end)) return undefined;

    if (
        start !== undefined &&
        end !== undefined &&
        (node.type === 'link' || (node.name === 'a' && node.type.startsWith('mdxJsx')))
    ) {
        return node;
    }
    for (const child of node.children ?? []) {
        const link = findLink(child, from, to);

        if (link) return link;
    }

    return undefined;
}

function containsLink(node: VisualMdxNode): boolean {
    return (
        node.type === 'link' ||
        node.type === 'linkReference' ||
        node.name === 'a' ||
        Boolean(node.children?.some(containsLink))
    );
}

function linkLabelLiteral(value: string): string {
    return `{${JSON.stringify(value).replace(/\|/g, '\\u007c')}}`;
}

export async function createSourceLinkEdit(source: string, from: number, to: number): Promise<LinkEdit> {
    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
    const wrap = (label: string, attributes: LinkAttributes) => {
        const opening = `<a${serializeLinkAttributes(attributes)}>`;
        const candidate = `${opening + (label || linkLabelLiteral(attributes.href))}</a>`;
        const anchor = findLink(parseVisualMdx(candidate), 0, 0);

        if (!anchor?.children?.some(containsLink)) return candidate;

        if (
            anchor.children.length === 1 &&
            anchor.children[0].type === 'link' &&
            anchor.children[0].children?.length === 1 &&
            anchor.children[0].children[0].type === 'text'
        ) {
            return `${opening + linkLabelLiteral(anchor.children[0].children[0].value ?? label)}</a>`;
        }
        throw new Error('Выделение содержит другую ссылку.');
    };
    let node: VisualMdxNode | undefined;

    try {
        node = findLink(parseVisualMdx(source), from, to);
    } catch {
        // The code editor also accepts work in progress. In that case use the active selection.
    }

    if (node?.type === 'link' && node.position) {
        const start = node.children?.[0]?.position?.start.offset;
        const end = node.children?.at(-1)?.position?.end.offset;
        const label = start !== undefined && end !== undefined ? source.slice(start, end) : '';
        const initial = { href: node.url ?? '', title: node.title };

        return {
            initial,
            from: node.position.start.offset,
            to: node.position.end.offset,
            replacement: (attributes) => wrap(label, attributes),
        };
    }

    if (node?.name === 'a' && node.position) {
        const start = node.position.start.offset;
        const attributes = (node.attributes ?? []) as JsxAttribute[];
        const managed: readonly string[] = ['href', 'target', 'rel'];
        const initial: LinkAttributes = { href: '' };
        const seen = new Set<string>();

        for (const attribute of attributes) {
            if (attribute.type !== 'mdxJsxAttribute') {
                throw new Error('Ссылки с динамическими атрибутами редактируются в исходном MDX.');
            }
            const key = attribute.name;

            if (key === 'href' || key === 'target' || key === 'rel') {
                if (typeof attribute.value !== 'string' || seen.has(key)) {
                    throw new Error('Адрес и флаги этой ссылки редактируются в исходном MDX.');
                }
                seen.add(key);
                initial[key] = attribute.value;
            }
        }

        const end = openingTagEnd(source, start, attributes.at(-1)?.position?.end.offset ?? start + 2);

        if (end < 0) throw new Error('Не удалось определить границы ссылки.');
        const opening = source.slice(start, end);
        const retained = attributes
            .filter((attribute) => !managed.includes(attribute.name ?? ''))
            .map((attribute) => source.slice(attribute.position.start.offset, attribute.position.end.offset));
        const suffix = opening.endsWith('/>') ? ' />' : '>';

        return {
            initial,
            from: start,
            to: end,
            replacement: (next) =>
                `<a${retained.map((attribute) => ` ${attribute}`).join('')}${serializeLinkAttributes(next)}${suffix}`,
        };
    }

    return {
        from,
        to,
        replacement: (attributes) => wrap(source.slice(from, to), attributes),
    };
}
