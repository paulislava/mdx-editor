import React, { useState, FC } from 'react';

import { ActionTooltip } from '../Editor/ActionTooltip';
import * as S from '../FragmentsPopup/FragmentsPopup.styled';
import { Fragment } from '../Editor/Editor.types';
import { useSetFalse, useSetTrue } from '../../hooks/booleans';
import { BigActionButton } from '../Editor/Editor.styled';
import { ActionIcon } from '../Editor/ActionIcon';
import { Popup } from '../Popup/Popup';
import { createFragmentReference } from '../../utils/fragmentMarker';

type FragmentsPopupButtonProps = {
    fragments?: Fragment[];
    allowCopy?: boolean;
    disabled?: boolean;
    onOpen?(): void;
    onChooseFragment(fragment: Fragment, linked: boolean): void;
};

const keys = ['fragments'];

export const FragmentsPopupButton: FC<FragmentsPopupButtonProps> = ({
    fragments,
    allowCopy,
    disabled,
    onOpen,
    onChooseFragment,
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const open = useSetTrue(setIsOpen);
    const close = useSetFalse(setIsOpen);

    if (!fragments?.length) {
        return null;
    }

    return (
        <>
            <ActionTooltip text="Фрагменты">
                <BigActionButton
                    as="button"
                    type="button"
                    aria-label="Фрагменты"
                    title="Фрагменты"
                    aria-expanded={isOpen}
                    disabled={disabled}
                    $compact
                    $open={isOpen}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                        onOpen?.();
                        open();
                    }}
                >
                    <ActionIcon name="fragments" />
                </BigActionButton>
            </ActionTooltip>
            {isOpen && (
                <Popup isOpen={isOpen} onClose={close} title="Фрагменты" keys={keys}>
                    <S.Fragments>
                        {fragments.map((fragment) => {
                            const linked = Boolean(createFragmentReference(fragment.documentId));
                            const choose = (asReference: boolean) => {
                                close();
                                onChooseFragment(fragment, asReference);
                            };

                            return (
                                <S.Fragment key={fragment.documentId ?? fragment.Title}>
                                    <S.FragmentAction
                                        type="button"
                                        aria-label={`Вставить фрагмент ${fragment.Title}`}
                                        disabled={disabled}
                                        onClick={() => choose(linked)}
                                    >
                                        <S.FragmentContent>
                                            <S.FragmentTitle as="span">{fragment.Title}</S.FragmentTitle>
                                            {fragment.Description && (
                                                <S.Description>{fragment.Description}</S.Description>
                                            )}
                                        </S.FragmentContent>
                                        {fragment.Preview && <S.Preview src={fragment.Preview.url} alt="" />}
                                    </S.FragmentAction>
                                    {allowCopy && linked && (
                                        <S.FragmentCopy
                                            type="button"
                                            aria-label={`Вставить копию фрагмента ${fragment.Title}`}
                                            disabled={disabled}
                                            onClick={() => choose(false)}
                                        >
                                            Вставить копию
                                        </S.FragmentCopy>
                                    )}
                                </S.Fragment>
                            );
                        })}
                    </S.Fragments>
                </Popup>
            )}
        </>
    );
};
