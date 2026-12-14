import type { MdxRenderError } from '../components/Editor/Editor.types';

import { standaloneFragmentReference } from './fragmentMarker';

type Fragment = { documentId?: string; Title: string; Content: string };
type Segment = { start: number; end: number; original: number; inserted: boolean };
type Point = { line: number; column: number; offset?: number; _index?: number; _bufferIndex?: number };

const offsetAt = (text: string, point: Point): number => {
    if (point.offset !== undefined && Number.isInteger(point.offset)) {
        return Math.max(0, Math.min(text.length, point.offset));
    }
    const lines = text.split('\n');
    const line = Math.max(1, Math.min(lines.length, point.line || 1));
    let offset = 0;
    for (let i = 0; i < line - 1; i += 1) offset += lines[i].length + 1;

    return offset + Math.min(lines[line - 1].length, Math.max(0, (point.column || 1) - 1));
};

const pointAt = (text: string, offset: number, original: Point): Point => {
    const prefix = text.slice(0, offset);
    const lastNewline = prefix.lastIndexOf('\n');

    return {
        ...original,
        line: prefix.split('\n').length,
        column: offset - lastNewline,
        offset,
        _index: 0,
        _bufferIndex: 0,
    };
};

export async function expandFragmentPreview(source: string, fragments: Fragment[]) {
    const catalogue = new Map(
        fragments
            .filter((fragment) => fragment.documentId)
            .map((fragment) => [fragment.documentId, fragment.Content ?? '']),
    );
    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
    const references = (text: string) => {
        const result: { start: number; end: number; id: string; indent: string }[] = [];
        try {
            const walk = (node: ReturnType<typeof parseVisualMdx>) => {
                const start = node.position?.start.offset;
                const end = node.position?.end.offset;

                if (node.type === 'mdxFlowExpression' && start !== undefined && end !== undefined) {
                    const reference = standaloneFragmentReference(text, start, end);

                    if (reference) result.push({ start, end, ...reference });
                }
                node.children?.forEach(walk);
            };
            walk(parseVisualMdx(text));
        } catch {
            // Let the renderer report malformed MDX without altering its source.
        }

        return result;
    };
    const formatReplacement = (replacement: string, before: string, after: string, indent: string) => {
        if (!replacement.trim()) return replacement;
        const previousLineEnding = before.match(/[^ \t\r\n][^\r\n]*(\r\n|\r|\n)[ \t]*$/)?.[1];
        const nextLineEnding = after.match(/^[ \t]*(\r\n|\r|\n)[ \t]*[^ \t\r\n]/)?.[1];
        const prefix = previousLineEnding && !/^[ \t]*[\r\n]/.test(replacement) ? previousLineEnding + indent : '';
        const suffix = nextLineEnding && !/[\r\n][ \t]*$/.test(replacement) ? nextLineEnding : '';
        const body = indent ? replacement.replace(/(\r\n|\r|\n)(?=[^\r\n])/g, `$1${indent}`) : replacement;

        return prefix + body + suffix;
    };
    let remainingReferences = 256;
    const expand = (text: string, path: string[]): string => {
        let result = '';
        let previous = 0;
        references(text).forEach((ref) => {
            const content = catalogue.get(ref.id);

            if (content === undefined || path.includes(ref.id) || path.length >= 32 || remainingReferences <= 0) return;
            remainingReferences -= 1;
            const before = text.slice(previous, ref.start);
            result +=
                before + formatReplacement(expand(content, [...path, ref.id]), before, text.slice(ref.end), ref.indent);
            previous = ref.end;
        });

        return result + text.slice(previous);
    };
    const segments: Segment[] = [];
    let expanded = '';
    let previous = 0;
    const append = (text: string, original: number, inserted: boolean) => {
        const start = expanded.length;
        expanded += text;
        segments.push({ start, end: expanded.length, original, inserted });
    };
    references(source).forEach((ref) => {
        const content = catalogue.get(ref.id);

        if (content === undefined || remainingReferences <= 0) return;
        remainingReferences -= 1;
        const before = source.slice(previous, ref.start);
        append(before, previous, false);
        append(
            formatReplacement(expand(content, [ref.id]), before, source.slice(ref.end), ref.indent),
            ref.start,
            true,
        );
        previous = ref.end;
    });
    append(source.slice(previous), previous, false);
    const segmentAt = (point: Point) => {
        const offset = offsetAt(expanded, point);

        return segments.find((item) => offset >= item.start && offset < item.end) ?? segments[segments.length - 1];
    };
    const mapPoint = (point: Point): Point => {
        const offset = offsetAt(expanded, point);
        const segment = segmentAt(point);
        const mapped = segment.inserted ? segment.original : segment.original + Math.max(0, offset - segment.start);

        return pointAt(source, Math.min(source.length, mapped), point);
    };
    const remapError = (error: MdxRenderError): MdxRenderError => {
        const mapped = { ...error };
        const position = error.place;
        const start = position && ('start' in position ? position.start : position);
        const point = start ?? (error.line === undefined ? undefined : { line: error.line, column: error.column ?? 1 });

        if (point && 'line' in point && segmentAt(point).inserted) mapped.ruleId = 'linked-fragment';

        if (error.line !== undefined) {
            const mappedPoint = mapPoint({ line: error.line, column: error.column ?? 1 });
            mapped.line = mappedPoint.line;
            mapped.column = mappedPoint.column;
        }

        if (error.place) {
            if ('start' in error.place) {
                mapped.place = {
                    start: mapPoint(error.place.start) as typeof error.place.start,
                    end: mapPoint(error.place.end) as typeof error.place.end,
                };
            } else mapped.place = mapPoint(error.place) as typeof error.place;
        }

        return mapped;
    };

    return { source: expanded, remapError };
}
