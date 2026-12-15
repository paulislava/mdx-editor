import type { MdxRenderError } from '../components/Editor/Editor.types';

import { HTMLHint } from './HTMLHint';

export function getHtmlHintMessages(content: string) {
    const rules = {
        'tagname-lowercase': false,
        'attr-lowercase': false,
        'attr-value-double-quotes': false,
        'doctype-first': false,
        'tag-pair': false,
        'spec-char-escape': false,
        'title-require': false,
        'id-unique': true,
        'src-not-empty': true,
        'attr-no-duplication': true,
    };
    try {
        return HTMLHint.verify(content, rules);
    } catch {
        return [];
    }
}

export async function getSyntaxError(content: string): Promise<MdxRenderError | undefined> {
    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
    try {
        parseVisualMdx(content);

        return undefined;
    } catch (failure) {
        const { line, column, place, ruleId, message } = failure as Error & Partial<MdxRenderError>;

        return { message, line, column, place, ruleId };
    }
}

export async function getMdxErrors(
    content: string,
    renderErrors: MdxRenderError[],
    includeWarnings = false,
): Promise<MdxRenderError[]> {
    const syntax = await getSyntaxError(content);
    const includesType = (type?: MdxRenderError['type']) =>
        !type || type === 'error' || (includeWarnings && type === 'warning');
    const editorErrors: MdxRenderError[] = getHtmlHintMessages(content)
        .filter(({ type }) => includesType(type))
        .map(({ message, line, col, type }) => ({ message, line, column: col, type }));
    const previewErrors = renderErrors.filter((error) => error && includesType(error.type));
    const unique = new Map<string, MdxRenderError>();
    // Strapi принимает до 20 диагностик, по 2000 символов на сообщение.
    // При длинном списке оставляем место для обоих источников.
    const errors = [
        ...(syntax ? [syntax] : []),
        ...previewErrors.slice(0, 10),
        ...editorErrors,
        ...previewErrors.slice(10),
    ];
    errors.forEach((error) => {
        const detail = typeof error.message === 'string' ? error.message : error.reason;
        const message = typeof detail === 'string' ? detail.trim().slice(0, 2000) : '';

        if (!message) return;
        const place = error.place && typeof error.place === 'object' ? error.place : undefined;
        const position = place && ('start' in place ? place.start : place);
        const line = error.line ?? position?.line;
        const column = error.column ?? position?.column;
        const diagnostic = {
            message,
            line: line && Number.isSafeInteger(line) && line > 0 ? line : undefined,
            column: column && Number.isSafeInteger(column) && column > 0 ? column : undefined,
        };
        const key = JSON.stringify(diagnostic);

        if (error.type === 'warning') {
            if (!unique.has(key)) unique.set(key, { ...diagnostic, type: 'warning' });
        } else {
            unique.set(key, diagnostic);
        }
    });

    return Array.from(unique.values());
}
