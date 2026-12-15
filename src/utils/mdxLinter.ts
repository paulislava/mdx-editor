import { Diagnostic, linter } from '@codemirror/lint';

import type { MdxRenderError } from '../components/Editor/Editor.types';

import { getHtmlHintMessages, getMdxErrors, getSyntaxError } from './mdxErrors';
import eyo from './eyo';
import { getCharNumber } from './charNumber';

export { getMdxErrors } from './mdxErrors';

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
