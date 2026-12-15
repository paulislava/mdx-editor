export function getKeyboardShortcuts() {
    const platform = typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent;
    const mac = /Mac|iPad|iPhone/i.test(platform);
    const windows = /^Win/i.test(platform);

    return {
        mac,
        windows,
        modifier: mac ? 'Cmd' : 'Ctrl',
        addComponent: windows ? 'Ctrl+Space' : 'Ctrl+I или Ctrl+Space',
    };
}
