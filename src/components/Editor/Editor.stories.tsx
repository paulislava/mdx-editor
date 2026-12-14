import React, { useCallback, useEffect, useState } from 'react';
import type { StoryFn, Meta } from '@storybook/react';

import { Container } from '../StorybookContainer/StorybookContainer';

import { Editor } from './Editor';
import { EditorOnChangeEvent, EditorProps, MdxComponents } from './Editor.types';

export default {
    title: 'Example/Editor',
    component: Editor,
} as Meta;

const editorName = 'editor';

type StoryProps = EditorProps & {
    componentsUrl?: string;
};

const Template: StoryFn<StoryProps> = ({ componentsUrl, components: rawComponents, ...props }) => {
    const [value, setValue] = useState<string>('');
    const [components, setComponents] = useState<MdxComponents>(rawComponents);

    const onChange = useCallback(
        (event: EditorOnChangeEvent) => {
            setValue(event.target.value);
        },
        [setValue],
    );

    useEffect(() => {
        if (componentsUrl) fetch(componentsUrl).then(async (res) => setComponents(await res.json()));
    }, [componentsUrl]);

    return (
        <Container>
            <Editor name={editorName} onChange={onChange} value={value} components={components} {...props} />
        </Container>
    );
};

export const Default = Template.bind({});
Default.args = {
    components: { Badge: [{ name: 'tone', type: 'string', possibleValues: ['neutral', 'accent'] }] },
    fragments: [
        {
            Title: 'Пример фрагмента',
            Content: 'Повторно используемый текст MDX.',
            Description: 'Образец содержимого фрагмента',
        },
    ],
} as Partial<StoryProps>;
