/** Old top-level views that now live as Settings sections. */
export const settingsAnchor = (target: string): string | null => (target === 'usage' || target === 'activity' ? target : null)
