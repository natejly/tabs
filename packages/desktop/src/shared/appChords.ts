// Every shortcut the app window handles, in one place: the badge labels (renderer/lib/shortcuts.ts) and what leaves a web page or an iframe for the app (main/appKeys.ts, main/web.ts) both read it.
// A new window-level shortcut is added here and nowhere else. Composer-scoped keys (⌘D dictate, ⌘⇧M/P/L) are not here: they act on the message box, which a page never replays into.
// "Mod" is ⌘ on macOS and Ctrl elsewhere; "Ctrl" is always Control. Letters, digits and , . match e.key; [ ] \ (and a letter with Option held) match e.code, since Shift and Option change e.key.
export const APP_CHORDS: Record<string, string> = {
  new: 'Mod+N', open: 'Mod+K', settings: 'Mod+,', stop: 'Mod+.', details: 'Mod+I', dev: 'Mod+Shift+T', files: 'Mod+Shift+E', newnote: 'Mod+Shift+N',
  composer: 'Mod+L', sidebar: 'Mod+B', hidesidebar: 'Mod+\\', find: 'Mod+F', thread: 'Mod+T', close: 'Mod+W', chatdrawer: 'Mod+J',
  layout: 'Mod+Shift+B', drawer: 'Mod+Alt+B', split: 'Mod+Shift+\\', prevtab: 'Mod+[', nexttab: 'Mod+]', prevbot: 'Mod+Alt+ArrowUp', nextbot: 'Mod+Alt+ArrowDown',
  recent: 'Ctrl+Tab', recentback: 'Ctrl+Shift+Tab',
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [[`agent:${n}`, `Mod+${n}`], [`section:${n}`, `Ctrl+${n}`]])),
}
/** Handled only by an owner's Browser tab (WebTab): from a Bot's tab or a frame ⌘R would be swallowed for nothing. */
export const OWNER_TAB_CHORDS: Record<string, string> = { reload: 'Mod+R' }

export interface KeyInput { key: string; code: string; shift: boolean; meta: boolean; control: boolean; alt: boolean }
const CODES: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash' }
const parse = (chord: string) => {
  const p = chord.split('+'), key = p[p.length - 1]!
  return { mod: p[0] === 'Mod', ctrl: p[0] === 'Ctrl', shift: p.includes('Shift'), alt: p.includes('Alt'), key, code: CODES[key] ?? (p.includes('Alt') && /^[A-Za-z]$/.test(key) ? `Key${key.toUpperCase()}` : undefined) }
}
const PARSED = Object.values(APP_CHORDS).map(parse)
const OWNER = [...PARSED, ...Object.values(OWNER_TAB_CHORDS).map(parse)]

/** Is this key press one of the app's shortcuts? `ownerTab`: it came from an owner's Browser tab, which also takes ⌘R. */
export function isAppChord(i: KeyInput, mac: boolean, ownerTab = false): boolean {
  const cmd = mac ? i.meta : i.control
  for (const c of ownerTab ? OWNER : PARSED) {
    if (c.shift !== i.shift || c.alt !== i.alt) continue
    if (c.ctrl ? !(i.control && !i.meta) : !(cmd && (mac ? !i.control : !i.meta))) continue // Mod: the platform's key alone; Ctrl: Control without ⌘
    if (c.code ? i.code === c.code : i.key.toLowerCase() === c.key.toLowerCase()) return true
  }
  return false
}
