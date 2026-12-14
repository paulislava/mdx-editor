type Node = {
    type: string;
    name?: string | null;
    children?: Node[];
    attributes?: { type?: string; name?: string; position?: Position }[];
    position?: Position;
};
type Position = { start: { offset?: number }; end: { offset?: number } };
export type AttributeDiagnostic = { from: number; to: number; message: string };
export type AttributeDraft = {
    name: string;
    opening: string;
    diagnostics(candidate: string): AttributeDiagnostic[];
    apply(candidate: string): string;
};

function quotePrefix(source: string, start: number): string {
    const lineStart = source.lastIndexOf('\n', start - 1) + 1;

    return /^(?:[ \t]*>[ \t]?)+/.exec(source.slice(lineStart, start))?.[0] ?? '';
}

export function openingTagEnd(source: string, start: number, afterAttributes: number): number {
    const depth = quotePrefix(source, start).split('>').length - 1;
    let offset = afterAttributes;
    while (offset < source.length) {
        const char = source[offset];

        if (char === '\n') {
            offset += 1;
            for (let level = 0; level < depth; level += 1) {
                const prefix = /^[ \t]*>[ \t]?/.exec(source.slice(offset));

                if (!prefix) break;
                offset += prefix[0].length;
            }
        } else if (/[ \t\r/]/.test(char)) {
            offset += 1;
        } else {
            return char === '>' ? offset + 1 : -1;
        }
    }

    return -1;
}

function openingRange(source: string, node: Node): { start: number; end: number } | undefined {
    if (!node.name || !['mdxJsxFlowElement', 'mdxJsxTextElement'].includes(node.type)) return undefined;
    const start = node.position?.start.offset;
    const nodeEnd = node.position?.end.offset;

    if (start == null || nodeEnd == null) return undefined;
    const attributes = node.attributes ?? [];
    const lastEnd = attributes.length
        ? attributes[attributes.length - 1].position?.end.offset
        : start + 1 + node.name.length;

    if (lastEnd == null) return undefined;
    const end = openingTagEnd(source, start, lastEnd);

    return end > start && end <= nodeEnd ? { start, end } : undefined;
}

function elements(root: Node): Node[] {
    return [root, ...(root.children ?? []).flatMap(elements)];
}

export async function createAttributeDraft(
    source: string,
    opening: string,
    target: number | { source: string; offset: number } = 0,
): Promise<AttributeDraft | undefined> {
    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
    const parse = (value: string) => parseVisualMdx(value) as Node;
    let root: Node;
    try {
        root = parse(source);
    } catch {
        return undefined;
    }
    const byOpening = typeof target === 'number';
    let occurrence = byOpening ? target : -1;
    let nameAtOffset: string | undefined;

    if (!byOpening) {
        const original = elements(parse(target.source)).filter((node) => openingRange(target.source, node));
        const anchor = original.find((node) => node.position?.start.offset === target.offset);

        if (!anchor?.name) return undefined;
        nameAtOffset = anchor.name;
        occurrence = original.filter((node) => node.name === nameAtOffset).indexOf(anchor);
    }

    if (!Number.isInteger(occurrence) || occurrence < 0) return undefined;
    const matches = elements(root).flatMap((node) => {
        const range = openingRange(source, node);

        if (!range) return [];
        const matchesTarget = byOpening ? source.slice(range.start, range.end) === opening : node.name === nameAtOffset;

        return matchesTarget ? [{ node, ...range }] : [];
    });
    const match = matches[occurrence];

    if (!match || !match.node.name || source.slice(match.start, match.end) !== opening) return undefined;
    const { name } = match.node;
    const selfClosing = /\/\s*>$/.test(opening);
    const prefix = quotePrefix(source, match.start);
    const diagnostics = (candidate: string): AttributeDiagnostic[] => {
        const invalid = (message: string): AttributeDiagnostic[] => [{ from: 0, to: candidate.length, message }];
        try {
            const sample = prefix + candidate + (selfClosing ? '' : `</${name}>`);
            const parsed = parse(sample);
            const node = elements(parsed).find(
                (child) => child.name === name && child.position?.start.offset === prefix.length,
            );

            if (!node) return invalid('Некорректное имя компонента или тег');
            const range = openingRange(sample, node);

            if (
                !range ||
                range.end !== prefix.length + candidate.length ||
                node.position?.end.offset !== sample.length ||
                /\/\s*>$/.test(candidate) !== selfClosing ||
                (node.children?.length ?? 0) !== 0
            ) {
                return invalid('Допускается изменение только открывающего тега');
            }
            const seen = new Set<string>();
            const duplicates: AttributeDiagnostic[] = [];
            (node.attributes ?? []).forEach((attribute) => {
                if (attribute.type !== 'mdxJsxAttribute' || !attribute.name) return;

                if (seen.has(attribute.name)) {
                    duplicates.push({
                        from: (attribute.position?.start.offset ?? prefix.length) - prefix.length,
                        to: (attribute.position?.end.offset ?? sample.length) - prefix.length,
                        message: `Повторный атрибут ${attribute.name}`,
                    });
                }
                seen.add(attribute.name);
            });

            if (duplicates.length) return duplicates;
            const result = source.slice(0, match.start) + candidate + source.slice(match.end);
            const changed = parse(result);
            const replaced = elements(changed).find(
                (item) => item.position?.start.offset === match.start && item.name === name,
            );
            const changedRange = replaced && openingRange(result, replaced);

            if (!changedRange || changedRange.end !== match.start + candidate.length) {
                return invalid('Изменение нарушает структуру документа');
            }

            return [];
        } catch (error) {
            const problem = error as { place?: { offset?: number; start?: { offset?: number } }; offset?: number };
            const offset =
                (problem?.place?.start?.offset ?? problem?.place?.offset ?? problem?.offset ?? -1) - prefix.length;
            const message = 'Некорректный синтаксис MDX';

            if (typeof offset === 'number' && offset >= 0 && offset < candidate.length) {
                return [{ from: offset, to: offset + 1, message }];
            }

            return invalid(message);
        }
    };

    return {
        name,
        opening,
        diagnostics,
        apply(candidate) {
            if (diagnostics(candidate).length) throw new Error('Некорректный открывающий тег');

            return source.slice(0, match.start) + candidate + source.slice(match.end);
        },
    };
}
