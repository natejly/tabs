// Copy is written for a Mac. Elsewhere "this Mac" reads "this computer", "in Finder" names the program that is really there and ⌘ chords read Ctrl+, at display time so message keys stay as they are.
type DesktopWindow = { window?: { desktop?: { environment?: { platform?: string } } } }
export function macHost(): boolean {
  const desktop = (globalThis as DesktopWindow).window?.desktop?.environment?.platform
  if (desktop) return desktop === 'darwin'
  if (typeof document !== 'undefined') return /Mac/i.test(navigator.platform)
  return typeof process === 'undefined' || process.platform === 'darwin'
}

const windowsHost = (): boolean => ((globalThis as DesktopWindow).window?.desktop?.environment?.platform ?? (typeof process === 'undefined' ? '' : process.platform)) === 'win32'

/** The non-Mac wording of a Mac sentence. "another Mac" and "a Mac" (a second, real Mac) are left alone. */
export function otherWords(s: string, windows = windowsHost()): string {
  return s
    .replace(/\b(?:Reveal|Show) in Finder\b/g, windows ? 'Show in Explorer' : 'Show in folder')
    .replace(/ the folder in Finder\b/g, windows ? ' the folder in Explorer' : ' the folder')
    .replace(/ in Finder\b/g, windows ? ' in Explorer' : ' in its folder')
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
