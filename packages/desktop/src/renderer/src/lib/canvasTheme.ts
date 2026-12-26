/** App theme -> the --bh-* vars a canvas frame applies (kit CSS + raw html read them); `get` reads an app CSS var like '--surface'. */
export function canvasTheme(get: (name: string) => string, dark: boolean): { scheme: 'dark' | 'light'; vars: Record<string, string> } {
  const map: Record<string, string> = { '--bh-bg': '--surface', '--bh-fg': '--text', '--bh-mute': '--text-2', '--bh-line': '--border', '--bh-accent': '--accent', '--bh-soft': '--surface-2' }
  // The app's chart colours, in the order its own charts use them.
  for (const [i, c] of ['blue', 'orange', 'green', 'purple', 'pink', 'teal', 'amber', 'red'].entries()) map[`--bh-chart-${i + 1}`] = `--gc-${c}`
  const vars: Record<string, string> = {}
  for (const [k, src] of Object.entries(map)) { const v = get(src).trim(); if (v) vars[k] = v }
  return { scheme: dark ? 'dark' : 'light', vars }
}

/** Live theme of the running app, read from <html> (set by applyLook). */
export function currentCanvasTheme(): ReturnType<typeof canvasTheme> {
  const root = document.documentElement
  const cs = getComputedStyle(root)
  return canvasTheme((n) => cs.getPropertyValue(n), root.dataset.theme === 'dark')
}
