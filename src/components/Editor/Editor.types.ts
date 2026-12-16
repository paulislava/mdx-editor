import type { ComponentPropsWithRef, ReactElement, ReactNode } from 'react';

type Maybe<T> = T | null;

interface EditorFieldProps {
    name: string;
    value?: Maybe<string>;
}

export type MdxAttribute = {
    name: string;
    type?: string;
    description?: string;
    possibleTypes?: string[];
    possibleValues?: (string | number | boolean)[];
    required?: boolean;
    valueDescriptions?: { value: string | number | boolean; description: string }[];
};

export type MdxComponentDefinition =
    | MdxAttribute[]
    | { title?: string; description?: string; attributes: MdxAttribute[] };
export type MdxComponents = Record<string, MdxComponentDefinition>;

export interface EditorOnChangeEvent {
    target: EditorFieldProps;
}

export type Fragment = {
    documentId?: string;
    Title: string;
    Content: string;
    Description?: string;
    Preview?: {
        url: string;
    };
};

export type MdxRenderError = {
    column?: number;
    file?: string;
    message: string;
    line?: number;
    name?: string;
    place?:
        | {
              _bufferIndex: number;
              _index: number;
              line: number;
              column: number;
              offset: number;
          }
        | {
              start: {
                  _bufferIndex: number;
                  _index: number;
                  line: number;
                  column: number;
                  offset: number;
              };
              end: {
                  _bufferIndex: number;
                  _index: number;
                  line: number;
                  column: number;
                  offset: number;
              };
          };
    reason?: string;
    ruleId?: string;
    source?: string;
    url?: string;
    type?: 'error' | 'warning' | 'hint';
};

export type FixChange = {
    from: number;
    to: number;
    originalText: string;
    fixedText: string;
    explanation: string;
};

export type FixResult = {
    fixedSource: string;
    changes: FixChange[];
};

export type AutoFixAdapter = {
    fix(source: string, errors?: MdxRenderError[]): Promise<FixResult>;
    fixError(source: string, error: MdxRenderError): Promise<FixResult>;
};

export type HeadingSelectProps = {
    value: number;
    options: { value: number; label: string }[];
    disabled: boolean;
    onChange(value: number): void;
};

export type AttributeSelectProps = {
    id: string;
    label: string;
    value: string;
    options: { value: string; label: string }[];
    allowCustomValue?: boolean;
    disabled?: boolean;
    errorId?: string;
    onChange(value: string): void;
};

export type AttributeCheckboxProps = {
    id?: string;
    label: string;
    describedBy?: string;
    checked: boolean;
    indeterminate?: boolean;
    disabled?: boolean;
    onChange?(checked: boolean): void;
};

export type AttributeDialogProps = {
    title: string;
    closeLabel?: string;
    children: ReactNode;
    onClose(): void;
};

export type AddAttributeProps = Omit<AttributeSelectProps, 'value'>;

export type AttributeInputProps = Pick<
    AttributeSelectProps,
    'id' | 'label' | 'value' | 'disabled' | 'errorId' | 'onChange'
> & {
    type: 'text' | 'number' | 'url';
    multiline?: boolean;
};

export type AttributeTooltipProps = { text: string; children: ReactElement };

export type AttributeApplyProps = { disabled: boolean; hasFieldErrors?: boolean; onClick(): void };

export type AttributeDiscardProps = { onCancel(): void; onDiscard(): void };

export type AttributeValidationProps = {
    errors: MdxRenderError[];
    sourceMode: boolean;
    onCancel(): void;
    onContinue(): void;
};

export type LinkActionsProps = { onClose(): void; onRemove?(): void };

export type MdxErrorsDialogProps = {
    errors: MdxRenderError[];
    canFix: boolean;
    fixIcon: ReactElement;
    onFix(error: MdxRenderError): void;
    onFixAll(): void;
    onClose(): void;
};

export type AttributeControls = {
    closeButton?(onClose: () => void): ReactNode;
    alert?(message: string, onClose: () => void): ReactNode;
    notifyError?(message: string): void;
    fieldError?(message: string): ReactNode;
    componentSearch?(props: Omit<ComponentPropsWithRef<'input'>, 'size'>): ReactNode;
    componentPicker?(props: {
        options: { value: string; label: string; description?: string }[];
        onChange(value: string): void;
    }): ReactNode;
    linkActions?(props: LinkActionsProps): ReactNode;
    confirmDiscard?(props: AttributeDiscardProps): ReactNode;
    confirmValidation?(props: AttributeValidationProps): ReactNode;
    apply?(props: AttributeApplyProps): ReactNode;
    input?(props: AttributeInputProps): ReactNode;
    tooltip?(props: AttributeTooltipProps): ReactNode;
    add?(props: AddAttributeProps): ReactNode;
    select?(props: AttributeSelectProps): ReactNode;
    checkbox?(props: AttributeCheckboxProps): ReactNode;
    dialog?(props: AttributeDialogProps): ReactNode;
};

export interface EditorProps extends EditorFieldProps {
    onChange(event: EditorOnChangeEvent): void;
    label?: string;
    required?: Maybe<boolean>;
    disabled?: Maybe<boolean>;
    fragments?: Fragment[];
    renderFragmentAction?(fragment: { documentId: string; title: string }): ReactNode;
    components?: Maybe<MdxComponents>;
    componentsLoading?: boolean;
    previewUrl?: string;
    toolbarActions?: ReactNode;
    autoFixUrl?: string;
    autoFixAdapter?: AutoFixAdapter;
    onAutoFixError?: (error: Error) => void;
    renderAutoFixError?: (message: string, dismiss: () => void) => ReactNode;
    renderErrorsDialog?: (props: MdxErrorsDialogProps) => ReactNode;
    visualModeEnabled?: boolean;
    defaultVisualMode?: boolean;
    onVisualModeChange?: (enabled: boolean) => void;
    visualLabelId?: string;
    attributeControls?: AttributeControls;
    attributePreviewKey?: string;
    onAttributePreviewError?: (message: string) => void;
    renderHeadingSelect?: (props: HeadingSelectProps) => ReactNode;
    keys?: string[];
}
