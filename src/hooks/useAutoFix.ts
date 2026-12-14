import { useCallback, useRef, useState } from 'react';
import type { ReactCodeMirrorRef } from '@uiw/react-codemirror';

import type { AutoFixAdapter, FixResult, MdxRenderError, FixChange } from '../components/Editor/Editor.types';
import { setChangesEffect } from '../extensions/highlightChanges';
import { setChangesData } from '../extensions/changesHoverTooltip';
import { validateFixResult } from '../utils/autoFixAdapter';

type UseAutoFixReturn = {
    isFixing: boolean;
    error: string | null;
    dismissError: () => void;
    fixAll: (errors?: MdxRenderError[]) => Promise<void>;
    fixError: (error: MdxRenderError) => Promise<void>;
};

// Диапазон вычисляется по фактическому результату, а не по координатам модели.
function changedRange(source: string, result: FixResult): FixChange[] {
    const fixed = result.fixedSource;

    if (source === fixed || !fixed.length) return [];

    let cursor = 0;
    let reconstructed = '';
    const ranges: FixChange[] = [];
    let consistent = result.changes.length > 0;
    for (const change of result.changes) {
        if (
            change.from < cursor ||
            change.from < 0 ||
            change.to < change.from ||
            change.to > source.length ||
            source.slice(change.from, change.to) !== change.originalText
        ) {
            consistent = false;
            break;
        }
        reconstructed += source.slice(cursor, change.from);
        const from = reconstructed.length;
        reconstructed += change.fixedText;
        ranges.push({ ...change, from, to: reconstructed.length });
        cursor = change.to;
    }
    reconstructed += source.slice(cursor);

    if (consistent && reconstructed === fixed) {
        return ranges.map((change) => {
            if (change.from !== change.to) return change;

            return change.from > 0 ? { ...change, from: change.from - 1 } : { ...change, to: 1 };
        });
    }
    let start = 0;
    while (start < source.length && start < fixed.length && source[start] === fixed[start]) start++;
    let end = fixed.length;
    let oldEnd = source.length;
    while (end > start && oldEnd > start && fixed[end - 1] === source[oldEnd - 1]) {
        end--;
        oldEnd--;
    }

    // Удалённый текст не занимает места: отмечаем соседний символ, если он есть.
    if (start === end) {
        if (start > 0) start--;
        else end++;
    }

    return [
        {
            from: start,
            to: end,
            originalText: source.slice(start, oldEnd),
            fixedText: fixed.slice(start, end),
            explanation: result.changes
                .map((change) => change.explanation)
                .filter(Boolean)
                .join('\n'),
        },
    ];
}

export function useAutoFix(
    adapter: AutoFixAdapter | null,
    value: string,
    onChange: (value: string) => void,
    viewRef: React.RefObject<ReactCodeMirrorRef>,
    onError?: (error: Error) => void,
    disabled = false,
    formatFixedSource?: (source: string) => Promise<string>,
): UseAutoFixReturn {
    const [isFixing, setIsFixing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const latestValue = useRef(value);
    latestValue.current = value;
    const pending = useRef(false);
    const disabledRef = useRef(disabled);
    disabledRef.current = disabled;

    const run = useCallback(
        async (operation: (source: string) => Promise<FixResult>) => {
            if (pending.current || disabledRef.current) return;
            const formSnapshot = latestValue.current;
            const initialView = viewRef.current?.view;
            const source = initialView ? initialView.state.doc.toString() : formSnapshot;
            pending.current = true;
            setIsFixing(true);
            setError(null);
            try {
                const result = validateFixResult(await operation(source));
                let fixedSource = result.fixedSource;
                if (formatFixedSource && fixedSource !== source) {
                    try {
                        fixedSource = await formatFixedSource(fixedSource);
                    } catch {
                        // Исправленный MDX можно применить при сбое форматирования.
                    }
                }

                if (disabledRef.current) return;
                const view = viewRef.current?.view;

                if (
                    latestValue.current !== formSnapshot ||
                    view !== initialView ||
                    (view && view.state.doc.toString() !== source)
                ) {
                    throw new Error('Текст изменился во время автоисправления. Повторите попытку.');
                }

                if (fixedSource === source) return;
                const changes = changedRange(source, { ...result, fixedSource });

                if (view) {
                    view.dispatch({
                        changes: { from: 0, to: source.length, insert: fixedSource },
                        effects: [setChangesEffect.of(changes), setChangesData.of(changes)],
                    });
                } else {
                    onChange(fixedSource);
                }
            } catch (err) {
                const failure = err instanceof Error ? err : new Error('Не удалось выполнить автоисправление');
                setError(failure.message);
                onError?.(failure);
            } finally {
                pending.current = false;
                setIsFixing(false);
            }
        },
        [formatFixedSource, onChange, onError, viewRef],
    );
    const fixAll = useCallback(
        async (errors?: MdxRenderError[]) => {
            if (adapter) await run((source) => adapter.fix(source, errors));
        },
        [adapter, run],
    );
    const fixError = useCallback(
        async (renderError: MdxRenderError) => {
            if (adapter) await run((source) => adapter.fixError(source, renderError));
        },
        [adapter, run],
    );

    const dismissError = useCallback(() => setError(null), []);

    return { isFixing, error, dismissError, fixAll, fixError };
}
