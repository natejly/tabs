/** Settings > Appearance > "Wrap long code lines": the starting state of each code view's own Wrap toggle (appearance.ts sets the attribute). */
export const codeWrapDefault = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.codeWrap !== undefined
