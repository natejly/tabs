// Copy is written for a Mac. Elsewhere "this Mac" reads "this computer" and ⌘ chords read Ctrl+, at display time so message keys stay as they are.
export function macHost(): boolean {
  const desktop = (globalThis as { window?: { desktop?: { environment?: { platform?: string } } } }).window?.desktop?.environment?.platform
  if (desktop) return desktop === 'darwin'
  if (typeof document !== 'undefined') return /Mac/i.test(navigator.platform)
  return typeof process === 'undefined' || process.platform === 'darwin'
}

/** The non-Mac wording of a Mac sentence. "another Mac" and "a Mac" (a second, real Mac) are left alone. */
export function otherWords(s: string): string {
  return s
    .replace(/\b([Tt]his|[Yy]our|[Tt]he) Mac\b(?! mini| app\b)/g, '$1 computer')
    .replace(/\bnew Mac\b/g, 'new computer')
    .replace(/⌘\/Ctrl\b/g, 'Ctrl')
    .replace(/⌘-click/g, 'Ctrl-click')
    .replace(/⌘([⌥⇧]*)\s?/g, (_m, mods: string) => `Ctrl+${mods.includes('⌥') ? 'Alt+' : ''}${mods.includes('⇧') ? 'Shift+' : ''}`)
    .replace(/↵/g, 'Enter')
}

const seen = new Map<string, string>() // t() asks for the same few thousand sentences on every render
export function forPlatform(s: string): string {
  if (macHost()) return s
  let out = seen.get(s)
  if (out === undefined) { if (seen.size > 8000) seen.clear(); seen.set(s, (out = otherWords(s))) }
  return out
}
