/** Font pickers (Settings > Appearance): a short list of common faces plus whatever the system lets us enumerate. */
export const MONO_FONTS = ['SF Mono', 'Menlo', 'Monaco', 'Courier New', 'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'IBM Plex Mono', 'Cascadia Code', 'Hack', 'Consolas']
export const UI_FONTS = ['Inter', 'SF Pro Text', 'Helvetica Neue', 'Arial', 'Avenir Next', 'Georgia', 'New York']

/** A face is fixed-width when a narrow and a wide letter measure the same. `width` measures one string in that face (a canvas in the app, a stub in tests). */
export function isMonospace(width: (text: string) => number): boolean {
  const i = width('iiiiiiiiii'), w = width('WWWWWWWWWW'), m = width('mmmmmmmmmm')
  return Math.abs(i - w) < 0.5 && Math.abs(i - m) < 0.5
}

/** Installed font families, from the browser's Local Font Access API when it is allowed here; [] otherwise (the picker keeps the common list). */
export async function installedFonts(): Promise<string[]> {
  try {
    const q = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts
    if (!q) return []
    return [...new Set((await q.call(window)).map((f) => f.family))].sort((a, b) => a.localeCompare(b))
  } catch { return [] }
}

let ctx: CanvasRenderingContext2D | null | undefined
/** Is the installed family fixed-width? Measured on a canvas; an unknown family falls back and reads as not fixed-width unless the fallback is. */
export function familyIsMonospace(family: string): boolean {
  ctx ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (!ctx) return true
  const c = ctx
  return isMonospace((t) => { c.font = `16px '${family.replace(/'/g, '')}', sans-serif`; return c.measureText(t).width })
}
