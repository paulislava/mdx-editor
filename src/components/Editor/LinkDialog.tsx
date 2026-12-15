import React, { useId, useState } from 'react';
import styled from 'styled-components';

import { ActionTooltip } from './ActionTooltip';
import { EditorDialog } from './EditorErrorDialog';
import type { AttributeControls } from './Editor.types';
import { isAllowedLink, type LinkAttributes } from './linkSource';

const Form = styled.form`
    display: grid;
    gap: 12px;

    [role='alert'] {
        color: currentColor;
        margin: 0;
    }
`;

const UrlField = styled.label`
    display: grid;
    gap: 6px;

    > input {
        box-sizing: border-box;
        width: 100%;
        padding: 8px;
        color: inherit;
        background: transparent;
        border: 1px solid #75758c;
        border-radius: 4px;
    }
`;

const Flag = styled.label`
    display: inline-flex;
    align-items: center;
    gap: 8px;
    width: fit-content;
`;

const Actions = styled.div`
    display: flex;
    justify-content: flex-end;
    gap: 8px;
`;

type Props = {
    initial?: LinkAttributes;
    controls?: AttributeControls;
    onApply(attributes: LinkAttributes): void;
    onClose(): void;
    onRemove?(): void;
};

export function LinkDialog({ initial, controls, onApply, onClose, onRemove }: Props) {
    const urlId = useId();
    const externalDescriptionId = useId();
    const [href, setHref] = useState(initial?.href ?? '');
    const initialRel = initial?.rel?.split(/\s+/) ?? [];
    const [newTab, setNewTab] = useState(initial?.target === '_blank');
    const [targetChanged, setTargetChanged] = useState(false);
    const [external, setExternal] = useState(initialRel.includes('nofollow'));
    const [error, setError] = useState<string>();
    const title = initial?.href ? 'Редактирование ссылки' : 'Новая ссылка';

    const changeHref = (value: string) => {
        setHref(value);
        setError(undefined);
    };

    const checkbox = (label: string, checked: boolean, onChange: (value: boolean) => void, describedBy?: string) => (
        <Flag>
            {controls?.checkbox?.({ label, checked, onChange, describedBy }) ?? (
                <input
                    type="checkbox"
                    aria-label={label}
                    aria-describedby={describedBy}
                    checked={checked}
                    onChange={(event) => onChange(event.target.checked)}
                />
            )}
            <span>{label}</span>
        </Flag>
    );
    const externalFlag = checkbox('Внешняя ссылка', external, setExternal, externalDescriptionId);
    const body = (
        <Form
            noValidate
            onSubmit={(event) => {
                event.preventDefault();
                const url = href.trim();

                if (!isAllowedLink(url)) {
                    setError('Укажите допустимый адрес ссылки.');

                    return;
                }

                const rel = new Set(
                    initialRel.filter((token) => token && token !== 'nofollow' && token !== 'noopener'),
                );

                if (external || newTab) rel.delete('opener');

                if (external) rel.add('nofollow');
                const preservesNoopener =
                    initialRel.includes('noopener') && !initialRel.includes('nofollow') && initial?.target !== '_blank';

                if (external || newTab || preservesNoopener) rel.add('noopener');
                const previousTarget = targetChanged ? null : initial?.target ?? null;

                try {
                    onApply({
                        href: url,
                        target: newTab ? '_blank' : previousTarget,
                        rel: [...rel].join(' ') || null,
                        title: initial?.title,
                    });
                } catch (failure) {
                    setError(failure instanceof Error ? failure.message : 'Не удалось сохранить ссылку.');
                }
            }}
        >
            <UrlField htmlFor={urlId}>
                Адрес ссылки
                {controls?.input?.({
                    id: urlId,
                    label: 'Адрес ссылки',
                    type: 'url',
                    value: href,
                    onChange: changeHref,
                }) ?? (
                    <input
                        id={urlId}
                        aria-label="Адрес ссылки"
                        type="url"
                        value={href}
                        onChange={(event) => changeHref(event.target.value)}
                    />
                )}
            </UrlField>
            {checkbox('Открывать в новой вкладке', newTab, (checked) => {
                setTargetChanged(true);
                setNewTab(checked);
            })}
            <span id={externalDescriptionId} hidden>
                nofollow, noopener
            </span>
            {controls?.tooltip?.({ text: 'nofollow, noopener', children: externalFlag }) ?? (
                <ActionTooltip text="nofollow, noopener">{externalFlag}</ActionTooltip>
            )}
            {error && <p role="alert">{error}</p>}
            {controls?.linkActions?.({ onClose, onRemove }) ?? (
                <Actions>
                    {onRemove && (
                        <button type="button" onClick={onRemove}>
                            Удалить ссылку
                        </button>
                    )}
                    <button type="button" onClick={onClose}>
                        Отмена
                    </button>
                    <button type="submit">Применить</button>
                </Actions>
            )}
        </Form>
    );

    return (
        controls?.dialog?.({ title, closeLabel: 'Закрыть редактор ссылки', children: body, onClose }) ?? (
            <EditorDialog title={title} compact onClose={onClose}>
                {body}
            </EditorDialog>
        )
    );
}
