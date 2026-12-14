import React, { useState, FC } from 'react';

import { ActionTooltip } from '../Editor/ActionTooltip';
import * as S from '../FragmentsPopup/FragmentsPopup.styled';
import { Fragment } from '../Editor/Editor.types';
import { useSetFalse, useSetTrue } from '../../hooks/booleans';
import { BigActionButton } from '../Editor/Editor.styled';
import { ActionIcon } from '../Editor/ActionIcon';
import { Popup } from '../Popup/Popup';

type FragmentsPopupButtonProps = {
    fragments?: Fragment[];
    onChooseFragment(fragment: Fragment): void;
};

const keys = ['fragments'];

export const FragmentsPopupButton: FC<FragmentsPopupButtonProps> = ({ fragments, onChooseFragment }) => {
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
                    $compact
                    $open={isOpen}
                    onClick={open}
                >
                    <ActionIcon name="fragments" />
                </BigActionButton>
            </ActionTooltip>
            {isOpen && (
                <Popup isOpen={isOpen} onClose={close} title="Фрагменты" keys={keys}>
                    <S.Fragments>
                        {fragments.map((fragment) => (
                            <S.Fragment
                                onClick={() => {
                                    close();
                                    onChooseFragment(fragment);
                                }}
                                key={fragment.Title}
                            >
                                <S.FragmentContent>
                                    <S.FragmentTitle>{fragment.Title}</S.FragmentTitle>
                                    {fragment.Description && <S.Description>{fragment.Description}</S.Description>}
                                </S.FragmentContent>

                                {fragment.Preview && <S.Preview src={fragment.Preview.url} />}
                            </S.Fragment>
                        ))}
                    </S.Fragments>
                </Popup>
            )}
        </>
    );
};
