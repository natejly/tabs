// Every shortcut the app window handles, in one place: the badge labels (renderer/lib/shortcuts.ts) and what leaves a web page or an iframe for the app (main/appKeys.ts, main/web.ts) both read it.
// A new window-level shortcut is added here and nowhere else. Composer-scoped keys (⌘⇧M/P/L) are not here: they act on the message box, which a page never replays into.
// "Mod" is ⌘ on macOS and Ctrl elsewhere; "Ctrl" is always Control. Letters, digits and , . match e.key; [ ] \ (and a letter with Option held, and a digit with Shift or Option held) match e.code, since Shift and Option change e.key.
/** Ctrl+1-N jump to a section on the Mac: Chat, Library, Settings (renderer/lib/nav.ts VIEWS; a test pins the count). Ctrl+4-9 are not the app's, so a web page keeps them. */
export const SECTION_COUNT = 3
export const APP_CHORDS: Record<string, string> = {
  new: 'Mod+N', open: 'Mod+K', settings: 'Mod+,', stop: 'Mod+.', stage: 'Mod+I', chatkey: 'Mod+U', fullkey: 'Mod+O', details: 'Mod+Shift+I', dev: 'Mod+Alt+Shift+D', files: 'Mod+Shift+E', newnote: 'Mod+Shift+N', approval: 'Mod+Shift+A', code: 'Mod+Shift+C',
  composer: 'Mod+L', sidebar: 'Mod+B', hidesidebar: 'Mod+\\', find: 'Mod+F', findnext: 'Mod+G', findprev: 'Mod+Shift+G', findsel: 'Mod+E', thread: 'Mod+T', reopen: 'Mod+Shift+T', settle: 'Mod+Shift+S', close: 'Mod+W',
  layout: 'Mod+Shift+B', chatonly: 'Mod+Alt+1', splitlayout: 'Mod+Alt+2', fulllayout: 'Mod+Alt+3', split: 'Mod+Shift+\\', splitright: 'Mod+Alt+\\', splitdown: 'Mod+Alt+Shift+\\', prevpane: 'Mod+Alt+[', nextpane: 'Mod+Alt+]',
  history: 'Mod+Y', back: 'Mod+[', forward: 'Mod+]', prevtab: 'Mod+Shift+[', nexttab: 'Mod+Shift+]', ctrltab: 'Ctrl+Tab', ctrltabback: 'Ctrl+Shift+Tab', prevbot: 'Mod+Alt+ArrowUp', nextbot: 'Mod+Alt+ArrowDown',
  newwindow: 'Mod+Alt+N', privatewindow: 'Mod+Alt+Shift+N', pinthread: 'Mod+Alt+P', copypr: 'Mod+Alt+C', copyprnum: 'Mod+Alt+K',
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`agent:${n}`, `Mod+${n}`])),
  ...Object.fromEntries(Array.from({ length: SECTION_COUNT }, (_, i) => [`section:${i + 1}`, `Ctrl+${i + 1}`])),
}
/** Handled only by an owner's Browser tab (WebTab): from a Bot's tab or a frame ⌘R would be swallowed for nothing. */
export const OWNER_TAB_CHORDS: Record<string, string> = { reload: 'Mod+R' }

export interface KeyInput { key: string; code: string; shift: boolean; meta: boolean; control: boolean; alt: boolean }
const CODES: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash' }
const codeOf = (key: string, shift: boolean, alt: boolean): string | undefined => CODES[key] ?? (alt && /^[A-Za-z]$/.test(key) ? `Key${key.toUpperCase()}` : (shift || alt) && /^[0-9]$/.test(key) ? `Digit${key}` : undefined)
const parse = (chord: string) => {
  const p = chord.split('+'), key = p[p.length - 1]!
  return { bare: p[0] !== 'Mod' && p[0] !== 'Ctrl', mod: p[0] === 'Mod', ctrl: p[0] === 'Ctrl', shift: p.includes('Shift'), alt: p.includes('Alt'), key, code: codeOf(key, p.includes('Shift'), p.includes('Alt')) }
}
let PARSED = Object.values(APP_CHORDS).map(parse)
let OWNER = [...PARSED, ...Object.values(OWNER_TAB_CHORDS).map(parse)]
/** The chords in force: the defaults plus the owner's rebinds (settings.keybindings; the renderer tells main, main/keyRules.ts). Chords with no menu item (F6, Shift+F10) are included, so a page forwards them too. */
export function setActiveChords(chords: readonly string[]): void {
  PARSED = chords.map(parse)
  OWNER = [...PARSED, ...Object.values(OWNER_TAB_CHORDS).map(parse)]
}

/** Is this key press one of the app's shortcuts? `ownerTab`: it came from an owner's Browser tab, which also takes ⌘R. */
export function isAppChord(i: KeyInput, mac: boolean, ownerTab = false): boolean {
  const cmd = mac ? i.meta : i.control
  for (const c of ownerTab ? OWNER : PARSED) {
    if (c.shift !== i.shift || c.alt !== i.alt) continue
    if (c.bare ? (i.control || i.meta) : c.ctrl ? !(i.control && !i.meta) : !(cmd && (mac ? !i.control : !i.meta))) continue // Mod: the platform's key alone; Ctrl: Control without ⌘
    if (c.code ? i.code === c.code : i.key.toLowerCase() === c.key.toLowerCase()) return true
  }
  return false
}
