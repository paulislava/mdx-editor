export function getPreviewOrigin(previewUrl: string | undefined): string | undefined {
    if (!previewUrl) return undefined;
    try {
        const url = new URL(previewUrl, window.location.href);

        return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined;
    } catch {
        return undefined;
    }
}
