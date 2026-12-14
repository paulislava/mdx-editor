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
        'tag-pair': true,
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

export function getMdxAutofixErrors(content: string, renderErrors: MdxRenderError[]): MdxRenderError[] {
    const editorErrors: MdxRenderError[] = getHtmlHintMessages(content)
        .filter(({ type }) => type === 'error')
        .map(({ message, line, col }) => ({ message, line, column: col }));
    const previewErrors = renderErrors.filter((error) => error && (!error.type || error.type === 'error'));
    const unique = new Map<string, MdxRenderError>();
    // Strapi принимает до 20 диагностик, по 2000 символов на сообщение.
    // При длинном списке оставляем место для обоих источников.
    const errors = [...previewErrors.slice(0, 10), ...editorErrors, ...previewErrors.slice(10)];
    for (const error of errors) {
        const detail = typeof error.message === 'string' ? error.message : error.reason;
        const message = typeof detail === 'string' ? detail.trim().slice(0, 2000) : '';
        if (!message) continue;
        const place = error.place && typeof error.place === 'object' ? error.place : undefined;
        const position = place && ('start' in place ? place.start : place);
        const line = error.line ?? position?.line;
        const column = error.column ?? position?.column;
        const diagnostic = {
            message,
            line: line && Number.isSafeInteger(line) && line > 0 ? line : undefined,
            column: column && Number.isSafeInteger(column) && column > 0 ? column : undefined,
        };
        unique.set(JSON.stringify(diagnostic), diagnostic);
        if (unique.size === 20) break;
    }
    return Array.from(unique.values());
}

export function getMdxDiagnostics(content: string, onFixError?: (error: MdxRenderError) => void): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];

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
