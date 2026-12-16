import type { MdxComponentDefinition } from '../components/Editor/Editor.types';

export const GRAPHQL_TYPENAME = '__typename';

export function componentAttributes(component?: MdxComponentDefinition) {
    const attributes = Array.isArray(component) ? component : component?.attributes ?? [];

    return attributes.filter((attribute) => attribute.name !== GRAPHQL_TYPENAME);
}

export function componentDescription(component?: MdxComponentDefinition) {
    return Array.isArray(component) ? undefined : component?.description?.trim() || undefined;
}

export function displayName(original: string, description?: string) {
    const label = description?.trim().replace(/[.!?,;:…\s]+$/, '');

    return label && label !== original ? `${label} (${original})` : original;
}

export function componentTitle(component?: MdxComponentDefinition) {
    return Array.isArray(component) ? undefined : component?.title?.trim() || undefined;
}
