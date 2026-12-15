import type { MdxRenderError } from '../components/Editor/Editor.types';

import { getPreviewOrigin } from './getPreviewOrigin';

const validationTimeout = 5_000;
let requestNumber = 0;

function isDiagnostic(value: unknown): value is MdxRenderError {
    return !!value && typeof value === 'object' && 'message' in value && typeof value.message === 'string';
}

function newErrorMessages(baseline: MdxRenderError[], candidate: MdxRenderError[]) {
    const isError = (error: MdxRenderError) => error.type !== 'warning' && error.type !== 'hint';
    const key = (error: MdxRenderError) => JSON.stringify([error.ruleId, error.reason || error.message]);
    const counts = new Map<string, number>();
    for (const error of baseline.filter(isError)) {
        const identity = key(error);
        counts.set(identity, (counts.get(identity) ?? 0) + 1);
    }

    return candidate.filter(isError).flatMap((error) => {
        const identity = key(error);
        const count = counts.get(identity) ?? 0;

        if (!count) return [error.message];
        counts.set(identity, count - 1);

        return [];
    });
}

export function validateAttributePreview(
    previewUrl: string,
    before: string,
    after: string,
    signal: AbortSignal,
): Promise<string[] | undefined> {
    const origin = getPreviewOrigin(previewUrl);

    if (!origin || signal.aborted) return Promise.resolve(undefined);

    if (before === after) return Promise.resolve([]);

    return new Promise((resolve) => {
        const iframe = document.createElement('iframe');
        iframe.title = 'Проверка атрибутов MDX';
        iframe.setAttribute('aria-hidden', 'true');
        iframe.tabIndex = -1;
        Object.assign(iframe.style, {
            position: 'fixed',
            visibility: 'hidden',
            pointerEvents: 'none',
            width: 'min(800px, 90vw)',
            height: 'min(600px, 90vh)',
        });
        const sources = [before, after];
        const requestId = String(++requestNumber);
        let step = 0;
        let baseline: MdxRenderError[] | undefined;
        let started = false;
        let cleanup: () => void;

        const finish = (messages?: string[]) => {
            cleanup();
            resolve(messages);
        };
        const abort = () => finish();
        const validationId = () => `${requestId}:${step}`;
        const sendSource = () => {
            iframe.contentWindow?.postMessage({ mdx: sources[step], mdxValidationId: validationId() }, origin);
        };
        const receive = (event: MessageEvent) => {
            if (event.source !== iframe.contentWindow || event.origin !== origin) return;
            const { data } = event;

            if (data?.mdxLoaded === true && !started) {
                if (data.mdxValidation !== true) {
                    finish();

                    return;
                }
                started = true;
                sendSource();

                return;
            }

            if (
                !started ||
                data?.mdxValidationId !== validationId() ||
                data.mdxSource !== sources[step] ||
                !Array.isArray(data.mdxDiagnostics) ||
                !data.mdxDiagnostics.every(isDiagnostic)
            ) {
                return;
            }

            if (baseline) {
                finish(newErrorMessages(baseline, data.mdxDiagnostics));

                return;
            }
            baseline = data.mdxDiagnostics;
            step += 1;
            sendSource();
        };

        const timer = window.setTimeout(abort, validationTimeout);
        cleanup = () => {
            window.clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            window.removeEventListener('message', receive);
            iframe.removeEventListener('error', abort);
            iframe.remove();
        };
        window.addEventListener('message', receive);
        signal.addEventListener('abort', abort, { once: true });
        iframe.addEventListener('error', abort, { once: true });
        iframe.src = previewUrl;
        document.body.append(iframe);
    });
}
