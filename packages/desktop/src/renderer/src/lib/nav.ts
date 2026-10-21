/** Rail views hidden unless Advanced mode is on. */
export const navVisible = (view: string, advanced: boolean): boolean => advanced || (view !== 'tasks' && view !== 'routines')

/** Old top-level views that now live as Settings sections. */
export const settingsAnchor = (target: string): string | null => (target === 'usage' || target === 'activity' ? target : null)
