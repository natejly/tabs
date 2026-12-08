/** ⌘/Ctrl-click or middle-click on an "open" control: the item opens in a background tab instead of taking focus. */
export const backgroundClick = (e?: { metaKey?: boolean; ctrlKey?: boolean; button?: number }): boolean => !!(e && (e.metaKey || e.ctrlKey || e.button === 1))
