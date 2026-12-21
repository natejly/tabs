// Every shortcut the app window handles, in one place: the badge labels (renderer/lib/shortcuts.ts) and what leaves a web page or an iframe for the app (main/appKeys.ts, main/web.ts) both read it.
// A new window-level shortcut is added here and nowhere else. Composer-scoped keys (⌘⇧M/P/L) are not here: they act on the message box, which a page never replays into.
// "Mod" is ⌘ on macOS and Ctrl elsewhere; "Ctrl" is always Control. Letters, digits and , . match e.key; [ ] \ (and a letter with Option held, and a digit with Shift or Option held) match e.code, since Shift and Option change e.key.
/** Ctrl+1-N jump to a section on the Mac: Chat, Library, Settings (renderer/lib/nav.ts VIEWS; a test pins the count). Ctrl+4-9 are not the app's, so a web page keeps them. */
export const SECTION_COUNT = 3
export const APP_CHORDS: Record<string, string> = {
  new: 'Mod+N', open: 'Mod+K', settings: 'Mod+,', stop: 'Mod+.', stage: 'Mod+I', chatkey: 'Mod+U', fullkey: 'Mod+O', details: 'Mod+Shift+I', dev: 'Mod+Alt+Shift+D', files: 'Mod+Shift+E', downloads: 'Mod+Shift+J', newnote: 'Mod+Shift+N', approval: 'Mod+Shift+A', code: 'Mod+Shift+C', theme: 'Mod+Alt+A', thememode: 'Mod+Alt+Shift+A', themeeditor: 'Mod+Alt+Shift+T', themerescue: 'Mod+Alt+Shift+R',
  composer: 'Mod+L', sidebar: 'Mod+B', sidebar2: 'Ctrl+Mod+S', hidesidebar: 'Mod+\\', find: 'Mod+F', findnext: 'Mod+G', findprev: 'Mod+Shift+G', findsel: 'Mod+E', thread: 'Mod+T', reopen: 'Mod+Shift+T', settle: 'Mod+Shift+S', close: 'Mod+W',
  layout: 'Mod+Shift+B', chatonly: 'Mod+Alt+1', splitlayout: 'Mod+Alt+2', fulllayout: 'Mod+Alt+3', split: 'Mod+Shift+\\', splitright: 'Mod+Alt+\\', splitdown: 'Mod+Alt+Shift+\\', prevpane: 'Mod+Alt+[', nextpane: 'Mod+Alt+]',
  history: 'Mod+Y', back: 'Mod+[', forward: 'Mod+]', prevtab: 'Mod+Shift+[', nexttab: 'Mod+Shift+]', ctrltab: 'Ctrl+Tab', ctrltabback: 'Ctrl+Shift+Tab', pgprev: 'Ctrl+PageUp', pgnext: 'Ctrl+PageDown', tabmoveprev: 'Ctrl+Shift+PageUp', tabmovenext: 'Ctrl+Shift+PageDown', prevbot: 'Mod+Alt+ArrowUp', nextbot: 'Mod+Alt+ArrowDown',
  bookmark: 'Mod+D', bookmarkall: 'Mod+Shift+D', bookmarks: 'Mod+Alt+B',
  newwindow: 'Mod+Alt+N', privatewindow: 'Mod+Alt+Shift+N', popout: 'Mod+Alt+O', pinthread: 'Mod+Alt+P', copypr: 'Mod+Alt+C', copyprnum: 'Mod+Alt+K', openeditor: 'Mod+Shift+O', wsmode: 'Mod+Shift+X', wtthread: 'Mod+Alt+T', modelprev: 'Mod+Shift+ArrowUp', modelnext: 'Mod+Shift+ArrowDown',
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`agent:${n}`, `Mod+${n}`])),
  ...Object.fromEntries(Array.from({ length: SECTION_COUNT }, (_, i) => [`section:${i + 1}`, `Ctrl+${i + 1}`])),
}
/** Handled only by an owner's Browser tab (WebTab): from a Bot's tab or a frame ⌘R would be swallowed for nothing. */
export const OWNER_TAB_CHORDS: Record<string, string> = { reload: 'Mod+R', hardreload: 'Mod+Shift+R', home: 'Mod+Shift+H' }

/**
 * Chrome's chords that a web tab takes for itself: while an owner's Browser tab has focus (never from a Bot's page or a frame) the page forwards these too, and WEB_MEANING says what they do.
 * Elsewhere the app's own meaning stands: ⌘W closes the chat tab, ⌘1-9 open Bots, ⌘⇧A jumps to the approval, ⌘←/→ switch tabs, ⌘⌥←/→ switch coding sessions.
 */
export const WEB_CHORDS: Record<string, string> = { webprev: 'Mod+Alt+ArrowLeft', webnext: 'Mod+Alt+ArrowRight', webback: 'Mod+ArrowLeft', webforward: 'Mod+ArrowRight' }

export interface KeyInput { key: string; code: string; shift: boolean; meta: boolean; control: boolean; alt: boolean }
const CODES: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash' }
const codeOf = (key: string, shift: boolean, alt: boolean): string | undefined => CODES[key] ?? (alt && /^[A-Za-z]$/.test(key) ? `Key${key.toUpperCase()}` : (shift || alt) && /^[0-9]$/.test(key) ? `Digit${key}` : undefined)
const parse = (chord: string) => {
  const p = chord.split('+'), key = p[p.length - 1]!
  return { bare: p[0] !== 'Mod' && p[0] !== 'Ctrl', mod: p[0] === 'Mod', ctrl: p[0] === 'Ctrl', both: p[0] === 'Ctrl' && p[1] === 'Mod', shift: p.includes('Shift'), alt: p.includes('Alt'), key, code: codeOf(key, p.includes('Shift'), p.includes('Alt')) }
}
let PARSED = Object.values(APP_CHORDS).map(parse)
const WEB = Object.values(WEB_CHORDS).map(parse)
let OWNER = [...PARSED, ...Object.values(OWNER_TAB_CHORDS).map(parse), ...WEB]
/** The chords in force: the defaults plus the owner's rebinds (settings.keybindings; the renderer tells main, main/keyRules.ts). Chords with no menu item (F6, Shift+F10) are included, so a page forwards them too. */
export function setActiveChords(chords: readonly string[]): void {
  PARSED = chords.map(parse)
  OWNER = [...PARSED, ...Object.values(OWNER_TAB_CHORDS).map(parse), ...WEB]
}

/** Is this key press one of the app's shortcuts? `ownerTab`: it came from an owner's Browser tab, which also takes ⌘R. */
export function isAppChord(i: KeyInput, mac: boolean, ownerTab = false): boolean {
  const cmd = mac ? i.meta : i.control
  for (const c of ownerTab ? OWNER : PARSED) {
    if (c.shift !== i.shift || c.alt !== i.alt) continue
    if (c.both) { if (!(mac && i.control && i.meta)) continue } // Ctrl+Mod: Control and ⌘ together (⌃⌘S); only the Mac has the pair
    else if (c.bare ? (i.control || i.meta) : c.ctrl ? !(i.control && !i.meta) : !(cmd && (mac ? !i.control : !i.meta))) continue // Mod: the platform's key alone; Ctrl: Control without ⌘
    if (c.code ? i.code === c.code : i.key.toLowerCase() === c.key.toLowerCase()) return true
  }
  return false
}

export type WebMeaning = { t: 'step'; dir: 1 | -1 } | { t: 'jump'; n: number | 'last' } | { t: 'search' } | { t: 'history'; dir: 1 | -1 } | { t: 'bookbar' }
/**
 * What a key press means in Chrome's terms, or null when the app's own meaning stands. Ctrl+PageUp/PageDown step tabs in any focus; the rest only when `web` (an owner's Browser tab has focus):
 * ⌘⌥←/→ step tabs, ⌘1-8 jump to tab N and ⌘9 to the last, ⌘⇧A opens tab search, ⌘←/→ go back and forward, ⌘⇧B shows or hides the bookmarks bar (elsewhere it cycles the layout). One table for main (what to forward), Stage.tsx and WebTab.tsx.
 */
export function webMeaning(i: KeyInput, mac: boolean, web: boolean): WebMeaning | null {
  if (i.control && !i.meta && !i.alt && !i.shift && (i.key === 'PageUp' || i.key === 'PageDown')) return { t: 'step', dir: i.key === 'PageUp' ? -1 : 1 }
  if (!web || !(mac ? i.meta && !i.control : i.control && !i.meta)) return null
  const arrow = i.key === 'ArrowLeft' ? -1 : i.key === 'ArrowRight' ? 1 : 0
  if (arrow && i.alt && !i.shift) return { t: 'step', dir: arrow }
  if (arrow && !i.alt && !i.shift) return { t: 'history', dir: arrow }
  if (i.shift && !i.alt && i.key.toLowerCase() === 'a') return { t: 'search' }
  if (i.shift && !i.alt && i.key.toLowerCase() === 'b') return { t: 'bookbar' }
  if (!i.shift && !i.alt && /^[1-9]$/.test(i.key)) return { t: 'jump', n: i.key === '9' ? 'last' : Number(i.key) }
  return null
}

/** The key press a chord makes (as the page would see it), for a menu click that replays the chord into the window (main/appMenu.ts): the renderer's key handlers then run it as if typed. `mac`: Mod is ⌘. */
export function chordToKey(chord: string, mac: boolean): KeyInput {
  const p = chord.split('+'), raw = p[p.length - 1]!, mods = p.slice(0, -1)
  const shift = mods.includes('Shift'), alt = mods.includes('Alt')
  const key = raw.length === 1 ? (shift ? raw.toUpperCase() : raw.toLowerCase()) : raw
  const code = codeOf(raw, shift, alt) ?? (raw.length === 1 && /[A-Za-z]/.test(raw) ? `Key${raw.toUpperCase()}` : /^[0-9]$/.test(raw) ? `Digit${raw}` : raw === ',' ? 'Comma' : raw === '.' ? 'Period' : raw)
  return { key, code, shift, alt, meta: mods.includes('Mod') && mac, control: mods.includes('Ctrl') || (mods.includes('Mod') && !mac) }
}

/**
 * Chords a Cocoa text field already owns (Chromium gives text fields the macOS key bindings) and the ones the system keeps (hide, minimise, quit, preferences, full screen, emoji).
 * No app chord may be one of these: while a field has focus the app would take the key from the text. A Shift variant of an arrow or Backspace chord (selection) counts as the same chord.
 */
export const RESERVED_COCOA: readonly string[] = [
  ...[...'AEKYFBNPOTDH'].map((l) => `Ctrl+${l}`), 'Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+Backspace', 'Mod+ArrowLeft', 'Mod+ArrowRight', 'Mod+Backspace', 'Ctrl+Mod+Space', 'Ctrl+Mod+Q',
]
/** System chords whose meaning the app must keep (⌘H hide, ⌘M minimise, ⌘Q quit, ⌘, Settings, ⌘` next window, ⌃⌘F full screen). */
export const RESERVED_SYSTEM: readonly string[] = ['Mod+H', 'Mod+M', 'Mod+Q', 'Mod+,', 'Mod+`', 'Ctrl+Mod+F']
const MODS = ['Ctrl', 'Mod', 'Alt', 'Shift']
const canon = (chord: string): string => { const p = chord.split('+'), key = p[p.length - 1]!; return [...MODS.filter((m) => p.slice(0, -1).includes(m) && !(m === 'Shift' && /^(Arrow(Left|Right)|Backspace)$/.test(key))), key.length === 1 ? key.toUpperCase() : key].join('+') }
const COCOA = new Set(RESERVED_COCOA.map(canon)), SYSTEM = new Set(RESERVED_SYSTEM.map(canon))
/** 'cocoa' when a text field owns the chord, 'system' when the system does, else null. */
export const reservedChord = (chord: string): 'cocoa' | 'system' | null => (COCOA.has(canon(chord)) ? 'cocoa' : SYSTEM.has(canon(chord)) ? 'system' : null)
/** App chords that ship on a reserved chord on purpose: Back and Forward (Chrome's ⌘←/→, only while no field has focus: WEB_CHORDS) and Settings (⌘, is the system's own Settings key). */
export const RESERVED_ALLOWED: readonly string[] = ['webback', 'webforward', 'settings']
