export function createFragmentReference(id?: string): string | undefined {
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return undefined;

    return `{/* mdx-fragment:${id} */}`;
}

export function readFragmentReference(raw: string): string | undefined {
    return /^\{\s*\/\*\s*mdx-fragment:([A-Za-z0-9_-]+)\s*\*\/\s*\}$/.exec(raw)?.[1];
}

export function standaloneFragmentReference(source: string, start: number, end: number) {
    const lineStart = Math.max(source.lastIndexOf('\n', start - 1), source.lastIndexOf('\r', start - 1)) + 1;
    const indent = source.slice(lineStart, start);
    const suffix = source.slice(end).split(/[\r\n]/, 1)[0];
    const raw = source.slice(start, end);

    if (/[^ \t]/.test(indent + suffix) || /[\r\n]/.test(raw)) return undefined;
    const id = readFragmentReference(raw);

    return id ? { id, indent } : undefined;
}
