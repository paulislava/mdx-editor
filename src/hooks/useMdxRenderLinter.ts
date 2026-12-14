import { RefObject, useEffect, useMemo, useState } from 'react';
import { Diagnostic, linter } from '@codemirror/lint';

import type { MdxRenderError } from '../components/Editor/Editor.types';
import { getPreviewOrigin } from '../utils/getPreviewOrigin';

type Position = {
    _bufferIndex: number;
    _index: number;
    line: number;
    column: number;
    offset: number;
};

export type { MdxRenderError } from '../components/Editor/Editor.types';
const noRenderErrors: MdxRenderError[] = [];

const isRenderError = (error: unknown): error is MdxRenderError =>
    !!error && typeof error === 'object' && ('message' in error || 'reason' in error);

const getDiagnosticStart = (place: MdxRenderError['place']): Position | undefined => {
    if (!place || typeof place !== 'object') return undefined;

    if ('start' in place) return place.start;

    return place;
};

const getDiagnosticEnd = (place: MdxRenderError['place']): Position | undefined =>
    place && typeof place === 'object' && 'end' in place ? place.end : undefined;

const uniqueDiagnostics = (errors: MdxRenderError[]) => {
    const byPosition = new Map<string, MdxRenderError>();
    errors.forEach((error) => {
        const { place } = error;
        const start = getDiagnosticStart(place);
        const end = getDiagnosticEnd(place);
        const key = JSON.stringify([
            error.type,
            error.ruleId,
            error.message || error.reason,
            start?.line ?? error.line,
            start?.column ?? error.column,
            end?.line,
            end?.column,
        ]);
        byPosition.set(key, error);
    });

    return [...byPosition.values()];
};

const matchesLegacyComponent = (error: MdxRenderError, source: string) => {
    if (error.ruleId !== 'missing-component') return true;

    const position = getDiagnosticStart(error.place);
    const line = position?.line ?? error.line;
    const column = position?.column ?? error.column;

    if (!line || !column) return false;

    const remainder = source.split('\n')[line - 1]?.slice(column - 1);
    const component = remainder?.match(/^<([A-Z][\w.:-]*)(?=[\s/>])/u)?.[1];

    return !!component && error.message?.includes(`"${component}"`);
};

export const useMdxRenderLinter = (
    value: unknown,
    previewRef: RefObject<HTMLIFrameElement>,
    onFixError?: (error: MdxRenderError) => void,
    previewUrl?: string,
    preview?: { source: string; remapError(error: MdxRenderError): MdxRenderError },
) => {
    const previewSource = preview?.source ?? String(value ?? '');
    const remapError = preview?.remapError;
    const [report, setReport] = useState<{
        value: unknown;
        previewUrl?: string;
        previewSource: string;
        errors: MdxRenderError[];
    }>();
    const renderErrors =
        report?.value === value && report?.previewUrl === previewUrl && report?.previewSource === previewSource
            ? report?.errors ?? noRenderErrors
            : noRenderErrors;

    useEffect(() => {
        setReport((previous) =>
            previous?.value === value &&
            previous?.previewUrl === previewUrl &&
            previous?.previewSource === previewSource
                ? previous
                : undefined,
        );
        const origin = getPreviewOrigin(previewUrl);
        const handleMessage = (event: MessageEvent) => {
            if (event.source !== previewRef.current?.contentWindow) return;

            if (previewUrl && event.origin !== origin) return;

            if (Array.isArray(event.data?.mdxDiagnostics)) {
                if (event.data.mdxSource === previewSource) {
                    setReport({
                        value,
                        previewUrl,
                        previewSource,
                        errors: uniqueDiagnostics(
                            event.data.mdxDiagnostics
                                .filter(isRenderError)
                                .map((error: MdxRenderError) => remapError?.(error) ?? error),
                        ),
                    });
                }

                return;
            }

            if (event.data?.mdxError === null) {
                setReport(undefined);
            } else if (typeof event.data?.mdxError === 'string') {
                try {
                    const error: unknown = JSON.parse(event.data.mdxError);

                    if (isRenderError(error) && matchesLegacyComponent(error, previewSource)) {
                        setReport((prev) => ({
                            value,
                            previewUrl,
                            previewSource,
                            errors: uniqueDiagnostics([
                                ...(prev?.value === value &&
                                prev?.previewUrl === previewUrl &&
                                prev?.previewSource === previewSource
                                    ? prev?.errors ?? []
                                    : []),
                                remapError?.(error) ?? error,
                            ]),
                        }));
                    }
                } catch (error) {
                    console.error('Failed to parse MDX error:', error);
                }
            }
        };

        window.addEventListener('message', handleMessage);

        return () => window.removeEventListener('message', handleMessage);
    }, [value, previewRef, previewUrl, previewSource, remapError]);

    const renderLinter = useMemo(
        () =>
            linter((view) => {
                const { doc } = view.state;
                const positionToOffset = ({ line, column }: Pick<Position, 'line' | 'column'>) => {
                    if (
                        !Number.isInteger(line) ||
                        line < 1 ||
                        line > doc.lines ||
                        !Number.isInteger(column) ||
                        column < 1
                    ) {
                        return undefined;
                    }
                    const { from, to } = doc.line(line);

                    return Math.min(from + column - 1, to);
                };
                const diagnostics: Diagnostic[] = [];

                renderErrors.forEach((renderError) => {
                    const { place } = renderError;
                    const position = getDiagnosticStart(place);
                    const line = position?.line ?? renderError.line;
                    const column = position?.column ?? renderError.column ?? 1;
                    const start = line === undefined ? undefined : positionToOffset({ line, column });
                    const from = start ?? 0;
                    const end = getDiagnosticEnd(place);
                    const to =
                        start === undefined
                            ? doc.length
                            : Math.max(from, (end && positionToOffset(end)) ?? doc.line(line).to);

                    const message = renderError.message || renderError.reason;

                    // Создаем диагностику с actions
                    const diagnostic: Diagnostic = {
                        severity: renderError.type ?? 'error',
                        message: message || 'Неизвестная ошибка',
                        from,
                        to,
                    };

                    const copyAction = {
                        name: '📋 Копировать ошибку',
                        apply: () => {
                            const errorInfo = `Ошибка MDX: ${JSON.stringify(renderError)}`;

                            navigator.clipboard.writeText(errorInfo).catch((err) => {
                                console.error('Failed to copy error:', err);
                            });
                        },
                    };

                    const actions = message ? [copyAction] : [];

                    // Добавляем действие "Подробнее" если есть URL
                    if (renderError.url) {
                        actions.push({
                            name: '📖 Подробнее об ошибке',
                            apply: () => {
                                window.open(renderError.url, '_blank', 'noopener,noreferrer');
                            },
                        });
                    }

                    // Добавляем действие "Исправить" если есть обработчик
                    if (onFixError) {
                        actions.push({
                            name: '🔧 Исправить',
                            apply: () => onFixError(renderError),
                        });
                    }

                    diagnostic.actions = actions;

                    diagnostics.push(diagnostic);
                });

                return diagnostics;
            }),
        [renderErrors, onFixError],
    );

    return { renderLinter, renderErrors };
};
