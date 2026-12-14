import React, { useState, FC, RefObject, useEffect, useMemo } from 'react';

import * as S from '../PreviewPopup/PreviewPopup.styled';
import { useSetFalse, useSetTrue } from '../../hooks/booleans';
import { BigActionButton } from '../Editor/Editor.styled';
import { Popup } from '../Popup/Popup';
import { getPreviewOrigin } from '../../utils/getPreviewOrigin';

type PreviewPopupButtonProps = {
    previewUrl: string;
    iframeRef: RefObject<HTMLIFrameElement>;
    value?: string;
    keys?: string[];
};

export const PreviewPopupButton: FC<PreviewPopupButtonProps> = ({ previewUrl, iframeRef, value, keys }) => {
    const [isOpen, setIsOpen] = useState(false);

    const close = useSetFalse(setIsOpen);
    const open = useSetTrue(setIsOpen);

    useEffect(() => {
        const origin = getPreviewOrigin(previewUrl);

        if (!origin) return;
        const sendSource = () => {
            iframeRef.current?.contentWindow?.postMessage({ mdx: value ?? '', mdxDiagnostics: true }, origin);
        };
        const handleMessage = (event: MessageEvent) => {
            if (
                event.origin === origin &&
                event.source === iframeRef.current?.contentWindow &&
                event.data?.mdxLoaded === true
            ) {
                sendSource();
            }
        };

        window.addEventListener('message', handleMessage);
        sendSource();

        return () => window.removeEventListener('message', handleMessage);
    }, [value, iframeRef, previewUrl]);

    const finalKeys = useMemo(() => ['preview', ...(keys || [])], [keys]);

    if (!previewUrl) {
        return null;
    }

    return (
        <>
            <BigActionButton as="button" type="button" aria-expanded={isOpen} $open={isOpen} onClick={open}>
                Предпросмотр
            </BigActionButton>

            <Popup isOpen={isOpen} onClose={close} title="Предпросмотр" keys={finalKeys} resizable>
                <S.Container key={previewUrl} src={previewUrl} ref={iframeRef} />
            </Popup>
        </>
    );
};
