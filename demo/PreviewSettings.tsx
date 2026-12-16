import React, { useState } from 'react';
import { Box, Button, Field, Modal, TextInput, Typography } from '@strapi/design-system';

import { demoPrNumber } from './demo';

export function PreviewSettings({ title, pr, onSave }: {
    title: string;
    pr?: string;
    onSave(pr?: string): void;
}) {
    const [value, setValue] = useState(pr ?? '');
    const [error, setError] = useState<string>();

    return (
        <Modal.Content>
            <Modal.Header closeLabel="Закрыть настройки предпросмотра PR">
                <Modal.Title>Предпросмотр PR</Modal.Title>
            </Modal.Header>
            <form noValidate onSubmit={(event) => {
                event.preventDefault();
                const input = value.trim();
                const number = demoPrNumber(input);
                if (input && !number) {
                    setError('Введите положительный номер PR до девяти цифр.');
                    return;
                }
                onSave(number);
            }}>
                <Modal.Body>
                    <Box paddingBottom={4}><Typography>{title}</Typography></Box>
                    <Field.Root name="demo-pr" error={error} hint="Оставьте поле пустым, чтобы вернуться к основному каталогу.">
                        <Field.Label>Номер PR</Field.Label>
                        <TextInput inputMode="numeric" value={value} onChange={(event) => {
                            setValue(event.target.value);
                            setError(undefined);
                        }} />
                        <Field.Hint />
                        <Field.Error />
                    </Field.Root>
                </Modal.Body>
                <Modal.Footer>
                    <Modal.Close><Button type="button" variant="tertiary">Отмена</Button></Modal.Close>
                    <Button type="submit">Сохранить</Button>
                </Modal.Footer>
            </form>
        </Modal.Content>
    );
}
