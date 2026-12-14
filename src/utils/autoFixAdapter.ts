import type { AutoFixAdapter, FixResult, MdxRenderError } from '../components/Editor/Editor.types';

export function validateFixResult(value: unknown): FixResult {
    const result = value as FixResult;

    if (
        !result ||
        typeof result.fixedSource !== 'string' ||
        !Array.isArray(result.changes) ||
        !result.changes.every(
            (change) =>
                change &&
                Number.isInteger(change.from) &&
                Number.isInteger(change.to) &&
                (typeof change.originalText === 'string' ||
                    (change.from === change.to && change.originalText === undefined)) &&
                typeof change.fixedText === 'string' &&
                typeof change.explanation === 'string',
        )
    ) {
        throw new Error('Некорректный ответ автоисправления');
    }

    return {
        ...result,
        changes: result.changes.map((change) =>
            change.originalText === undefined ? { ...change, originalText: '' } : change,
        ),
    };
}

export function createAutoFixAdapter(url: string): AutoFixAdapter {
    const request = async (body: object): Promise<FixResult> => {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });

        if (!res.ok) throw new Error(`Ошибка автоисправления: HTTP ${res.status}`);

        return validateFixResult(await res.json());
    };

    return {
        fix: (source: string, errors?: MdxRenderError[]) => request({ source, errors }),
        fixError: (source: string, singleError: MdxRenderError) => request({ source, singleError }),
    };
}
