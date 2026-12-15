import { Diagnostic, linter } from '@codemirror/lint';

import type { MdxRenderError } from '../components/Editor/Editor.types';

import { HTMLHint } from './HTMLHint';
import eyo from './eyo';
import { getCharNumber } from './charNumber';

function getHtmlHintMessages(content: string) {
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

async function getSyntaxError(content: string): Promise<MdxRenderError | undefined> {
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

export async function getMdxAutofixErrors(content: string, renderErrors: MdxRenderError[]): Promise<MdxRenderError[]> {
    return (await getMdxErrors(content, renderErrors)).slice(0, 20);
}

export async function getMdxDiagnostics(
    content: string,
    onFixError?: (error: MdxRenderError) => void,
): Promise<Diagnostic[]> {
    const diagnostics: Diagnostic[] = [];
    const syntax = await getSyntaxError(content);

    if (syntax) {
        const line = syntax.line ?? 1;
        const column = syntax.column ?? 1;
        const from = Math.min(content.length, getCharNumber(content, line, column));
        const end = syntax.place && 'end' in syntax.place ? syntax.place.end?.offset : undefined;
        diagnostics.push({
            from,
            to: Math.min(content.length, Math.max(from + 1, end ?? from)),
            severity: 'error',
            message: syntax.message,
            actions: onFixError ? [{ name: '🔧 Исправить', apply: () => onFixError(syntax) }] : undefined,
        });
    }

    getHtmlHintMessages(content).forEach((message) => {
        let from = getCharNumber(content, message.line, message.col);

        let to = message.raw.length > 0 ? from + message.raw.length - 1 : from + 1;

        if (to > content.length) {
            to--;
            from--;
        }

        diagnostics.push({
            from,
            to,
            severity: message.type,
            message: message.message,
            actions: onFixError
                ? [
                      {
                          name: '🔧 Исправить',
                          apply: () =>
                              onFixError({ message: message.message, line: message.line, column: message.col }),
                      },
                  ]
                : undefined,
        });
    });

    const eyoMessages = eyo.lint(content, false);
    eyoMessages.forEach((message) => {
        const positions = Array.isArray(message.position) ? message.position : [message.position];

        positions.forEach((position) => {
            diagnostics.push({
                from: position.index,
                to: position.index + message.before.length,
                severity: 'warning',
                message: `Возможно: ${message.after}`,
            });
        });
    });

    return diagnostics;
}

export default function mdxLinter(onFixError?: (error: MdxRenderError) => void) {
    return linter((view) => getMdxDiagnostics(view.state.doc.toString(), onFixError));
}
