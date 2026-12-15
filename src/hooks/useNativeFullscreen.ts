import { useCallback, useEffect, useRef } from 'react';

type NativeFullscreen = {
    element: Element;
    owned: boolean;
    pending: boolean;
    participants: Set<() => void>;
    onChange: () => void;
};

let active: NativeFullscreen | undefined;

function clearFullscreen() {
    if (active) document.removeEventListener('fullscreenchange', active.onChange);
    active = undefined;
}

function handleFullscreenChange() {
    if (!active || document.fullscreenElement) return;

    const { participants } = active;
    clearFullscreen();
    participants.forEach((onExit) => onExit());
}

function releaseIfUnused() {
    if (!active || active.pending || active.participants.size) return;

    const { element, owned } = active;
    clearFullscreen();

    if (owned && document.fullscreenElement === element) {
        document.exitFullscreen().catch(() => undefined);
    }
}

export function useNativeFullscreen(onExit: () => void) {
    const exitCallback = useRef(onExit);
    exitCallback.current = onExit;

    const restoreWindow = useCallback(() => exitCallback.current(), []);

    const exit = useCallback(() => {
        active?.participants.delete(restoreWindow);
        releaseIfUnused();
    }, [restoreWindow]);

    const enter = useCallback(() => {
        if (active) {
            active.participants.add(restoreWindow);

            return;
        }

        const existing = document.fullscreenElement;
        // Fullscreen on the document root keeps all the admin portal dialogs visible.
        const root = document.documentElement;

        if (!existing && typeof root.requestFullscreen !== 'function') return;

        const session: NativeFullscreen = {
            element: existing ?? root,
            owned: !existing,
            pending: !existing,
            participants: new Set([restoreWindow]),
            onChange: handleFullscreenChange,
        };
        active = session;
        document.addEventListener('fullscreenchange', session.onChange);

        if (!existing) {
            root.requestFullscreen({ navigationUI: 'hide' })
                .then(() => {
                    if (active !== session) return;
                    session.pending = false;
                    releaseIfUnused();
                })
                .catch(() => {
                    if (active === session) clearFullscreen();
                });
        }
    }, [restoreWindow]);

    useEffect(() => exit, [exit]);

    return { enter, exit };
}
