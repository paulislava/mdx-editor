import type { MdxComponentDefinition } from '../components/Editor/Editor.types';

export function componentAttributes(component?: MdxComponentDefinition) {
    return Array.isArray(component) ? component : component?.attributes ?? [];
}

export function componentDescription(component?: MdxComponentDefinition) {
    return Array.isArray(component) ? undefined : component?.description?.trim() || undefined;
}
