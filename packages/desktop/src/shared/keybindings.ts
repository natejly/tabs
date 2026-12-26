// Keybinding rules: the owner's rebinds over the default chords (appChords.ts), plus the keys that have no menu item (F6, Shift+F10). Pure: the Settings page, the renderer hook and the test read it.
// A rule is { command, key, when? }: `command` is a chord id (APP_CHORDS or EXTRA_CHORDS), written "-id" to unbind it; `key` is a chord ("Mod+Shift+K", "F6"); `when` is "typing", "!terminal && !typing"... Last rule per command wins.
import type { KeyRule } from '@boathouse/protocol'
import { APP_CHORDS, reservedChord } from './appChords'
import { CODE_CHORDS, CODE_LABELS, CODE_UNBOUND, CODE_WHEN, isCodeCommand } from './codeChords'

/** Defaults the app handles itself with no menu entry (renderer/lib/keyRules.ts runs them). */
export const EXTRA_CHORDS: Record<string, string> = { areanext: 'F6', areaprev: 'Shift+F6', contextmenu: 'Shift+F10', rename: 'F2', sendnext: 'Mod+Shift+Enter', recentnext: 'Ctrl+Alt+Tab', recentprev: 'Ctrl+Alt+Shift+Tab', turnprev: 'Alt+ArrowUp', turnnext: 'Alt+ArrowDown', undo: 'Mod+Z', stash: 'Mod+S', neednext: 'Mod+Alt+J' } // stash: the message box's own key (stay out of APP_CHORDS: those reach the menu and leave web pages, and ⌘S saves a page)
export const EXTRA_LABELS: Record<string, string> = { areanext: 'Next area (sidebar, chat, tabs, side panels)', areaprev: 'Previous area', contextmenu: 'Open the context menu of the focused item', rename: 'Rename the focused Bot, crew or pinned site', sendnext: 'Send the message and go to the next Bot', recentnext: 'Switch to the next recent tab (hold to see the list)', recentprev: 'Switch to the previous recent tab', turnprev: 'Jump to the previous message in the open thread', turnnext: 'Jump to the next message in the open thread', wsmode: 'Start a coding task in a new worktree or the current checkout (switch)', wtthread: 'New coding task in this session\'s worktree', undo: 'Undo the last pin, settle or group change in the Sessions list (5 seconds)', neednext: 'Go to the next thing that needs you (Bots and coding sessions)' }
/** Where an extra chord applies unless the owner's rule says otherwise: F2 in a text field is the field's. */
export const EXTRA_WHEN: Record<string, string> = { rename: '!typing', ...CODE_WHEN }
/** Commands with no default key: they show in Settings > Keybindings as unbound until the owner picks a key. */
export const UNBOUND_LABELS: Record<string, string> = { citeselection: 'Quote the selected reply text in the message box', previousturn: 'Previous turn in the coding transcript (the rail beside it)', nextturn: 'Next turn in the coding transcript', sendqueued: 'Send the queued messages of the open coding session now', ...CODE_UNBOUND }
export const DEFAULT_CHORDS: Record<string, string> = { ...APP_CHORDS, ...EXTRA_CHORDS, ...CODE_CHORDS }
/** Chords the Settings page lets the owner rebind: the numbered ranges (Bot 1-9, section 1-3) stay fixed. */
export const REBINDABLE = [...Object.keys(DEFAULT_CHORDS).filter((id) => !/^(agent|section):\d$/.test(id)), ...Object.keys(UNBOUND_LABELS)]

export interface KeyLike { key: string; code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }
const BY_CODE: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Backslash: '\\' }
const SHIFTED: Record<string, string> = { Comma: ',', Period: '.' } // Shift turns these into < and >

/** The chord a key press makes ("Mod+Alt+Shift+\\"), or null while only modifiers are held. Mod is the platform's app key; Ctrl is Control on the Mac. */
export function chordOf(e: KeyLike, mac: boolean): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) return null
  const mod = mac ? e.metaKey : e.ctrlKey
  const ctrl = mac && e.ctrlKey
  if (!mac && e.metaKey) return null
  const key = BY_CODE[e.code] ?? (e.shiftKey ? SHIFTED[e.code] : undefined) ?? (e.altKey && /^(Key[A-Z]|Digit\d)$/.test(e.code) ? e.code.slice(e.code.startsWith('Key') ? 3 : 5) : e.key.length === 1 ? e.key.toUpperCase() : e.key)
  return [ctrl && mod ? 'Ctrl' : mod && 'Mod', ctrl && mod ? 'Mod' : ctrl && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+')
}

/** A chord worth binding: an F-key, or any key held with Mod, Ctrl or Alt; never a bare letter (those type). */
export const bindable = (k: string): boolean => (/^(Mod|Ctrl|Alt)\+/.test(k) || /(^|\+)F\d{1,2}$/.test(k)) && !reservedChord(k)

/** Flags a `when` may name (renderer/lib/keyRules.ts fills them from the key press's target). */
export const WHEN_FLAGS = ['typing', 'terminal', 'editor', 'web', 'modal', 'composer', 'sidebar', 'chat', 'stage'] as const

function evalWhen(when: string, ctx: Record<string, boolean>): boolean {
  const t = when.match(/[A-Za-z]+|&&|\|\||[!()]|\S/g) ?? []
  let i = 0
  const or = (): boolean => { let v = and(); while (t[i] === '||') { i++; const r = and(); v = v || r } return v }
  const and = (): boolean => { let v = not(); while (t[i] === '&&') { i++; const r = not(); v = v && r } return v }
  const not = (): boolean => {
    if (t[i] === '!') { i++; return !not() }
    if (t[i] === '(') { i++; const v = or(); if (t[i++] !== ')') throw new Error('Missing a closing )'); return v }
    const w = t[i++]
    if (!w || !/^[A-Za-z]+$/.test(w)) throw new Error('A condition name is missing')
    return !!ctx[w]
  }
  const v = or()
  if (i < t.length) throw new Error(`Unexpected "${t[i]}"`)
  return v
}
/** `when` over named flags: `!typing && (terminal || web)`. `!`, `&&`, `||` and parentheses; `&&` binds tighter. Empty is always true; an unknown flag is false; a malformed condition is false (whenError says why). */
export function whenOk(when: string | undefined, ctx: Record<string, boolean>): boolean {
  if (!when?.trim()) return true
  try { return evalWhen(when, ctx) } catch { return false }
}
/** Why a `when` does not parse or names an unknown flag, or null when it is fine (the Settings page shows it). */
export function whenError(when: string): string | null {
  if (!when.trim()) return null
  const bad = (when.match(/[A-Za-z]+/g) ?? []).find((w) => !(WHEN_FLAGS as readonly string[]).includes(w))
  if (bad) return `Unknown condition "${bad}". Use ${WHEN_FLAGS.join(', ')}.`
  try { evalWhen(when, {}); return null } catch (e) { return (e as Error).message }
}

export interface Binding { key: string; when?: string; custom: boolean }
/** `script.<id>.run`: a project action, unbound until the owner picks a key. */
export const SCRIPT_COMMAND = /^script\.([A-Za-z0-9_-]{1,40})\.run$/
/** Effective bindings: defaults, then the owner's rules in order. A rule with no usable key or "-id" unbinds. */
export function effective(rules: readonly KeyRule[]): Record<string, Binding> {
  const out: Record<string, Binding> = Object.fromEntries(Object.entries(DEFAULT_CHORDS).map(([id, key]) => [id, { key, ...(EXTRA_WHEN[id] ? { when: EXTRA_WHEN[id] } : {}), custom: false }]))
  for (const r of rules) {
    if (r.command.startsWith('-')) { delete out[r.command.slice(1)]; continue }
    if (r.command in DEFAULT_CHORDS || r.command in UNBOUND_LABELS || SCRIPT_COMMAND.test(r.command)) out[r.command] = { key: r.key, ...(r.when ? { when: r.when } : {}), custom: true }
  }
  return out
}

/** The chords main needs (id -> key): all bound commands, except keys that mean something inside a page (F2, Shift+F10, send-and-next). */
export function chordsForMain(rules: readonly KeyRule[]): Record<string, string> {
  return Object.fromEntries(Object.entries(effective(rules)).filter(([id]) => !['rename', 'contextmenu', 'sendnext', 'turnprev', 'turnnext', 'undo', 'citeselection', 'previousturn', 'nextturn', 'sendqueued'].includes(id) && !isCodeCommand(id)).map(([id, b]) => [id, b.key]))
}

/** Two bindings fight when they share a key and their contexts can both hold (either has no `when`, or they are equal). */
export function conflicts(rules: readonly KeyRule[]): { key: string; commands: string[] }[] {
  const by = new Map<string, [string, Binding][]>()
  for (const [id, b] of Object.entries(effective(rules))) by.set(b.key, [...(by.get(b.key) ?? []), [id, b]])
  return [...by].flatMap(([key, l]) => {
    // A session-tab default on an app chord is on purpose (the tab takes it first); only a session key the owner picked is worth flagging.
    const hit = l.filter(([x, a]) => l.some(([y, b]) => b !== a && (!a.when || !b.when || a.when === b.when) && (isCodeCommand(x) === isCodeCommand(y) || (isCodeCommand(x) ? a : b).custom)))
    return hit.length > 1 ? [{ key, commands: hit.map(([id]) => id) }] : []
  })
}

/** Rules after rebinding `id` to `key` (null = unbind, undefined = back to the default; `when` limits where it applies). The new key's bound commands are not touched: the page shows the conflict. */
export function rebind(rules: readonly KeyRule[], id: string, key: string | null | undefined, when?: string): KeyRule[] {
  const rest = rules.filter((r) => r.command.replace(/^-/, '') !== id)
  if (key === undefined || (key === null && !DEFAULT_CHORDS[id])) return rest // nothing to unbind: a command with no key of its own is unbound without a rule
  return [...rest, key === null ? { command: `-${id}`, key: DEFAULT_CHORDS[id]! } : { command: id, key, ...(when?.trim() ? { when: when.trim() } : {}) }]
}

/** Names for the Settings page; an id missing here shows as its id. */
export const LABELS: Record<string, string> = {
  ...EXTRA_LABELS, ...CODE_LABELS, ...UNBOUND_LABELS, new: 'New tab', open: 'Open anything', settings: 'Settings', stop: 'Stop the current run', stage: 'Split layout', chatkey: 'Chat only layout', fullkey: 'Full layout', details: 'Details tab', dev: 'Dev mode', files: 'Library tab', newnote: 'New note', approval: 'Jump to the waiting approval', code: 'Start a coding session', theme: 'Change theme', thememode: 'Cycle the mode (System, Light, Dark)', themeeditor: 'Open the theme editor', themerescue: 'Switch to a built-in theme (turns custom theme CSS off)',
  composer: 'Focus the message box or address', sidebar: 'Hide or show the sidebar', sidebar2: 'Hide or show the sidebar (second key)', hidesidebar: 'Hide or show the sidebar (third key)', find: 'Find in the thread or page', findnext: 'Next find match', findprev: 'Previous find match', findsel: 'Search for the selection', thread: 'New tab (second key)', reopen: 'Reopen closed tab', close: 'Close tab',
  layout: 'Cycle layouts', chatonly: 'Chat only (second key)', splitlayout: 'Split (second key)', fulllayout: 'Full (second key)', split: 'Split with previous tab', splitright: 'Split right', splitdown: 'Split below', prevpane: 'Previous pane', nextpane: 'Next pane',
  pinthread: 'Pin or unpin the session', copypr: 'Copy pull request link', copyprnum: 'Copy pull request number',
  settle: 'Settle the open session', modelprev: 'Model picker: previous provider', modelnext: 'Model picker: next provider', stash: 'Stash the draft in the message box (empty box brings it back)', bookmark: 'Bookmark this tab', bookmarkall: 'Bookmark all tabs', bookmarks: 'Bookmark manager', newwindow: 'New window', privatewindow: 'New private window', popout: 'Open this tab or chat in its own window', history: 'History', downloads: 'Downloads', back: 'Back', forward: 'Forward', prevtab: 'Previous tab', nexttab: 'Next tab', ctrltab: 'Next tab (Ctrl Tab)', ctrltabback: 'Previous tab (Ctrl Shift Tab)', pgprev: 'Previous tab (Ctrl PageUp)', pgnext: 'Next tab (Ctrl PageDown)', tabmoveprev: 'Move tab left (Ctrl Shift PageUp)', tabmovenext: 'Move tab right (Ctrl Shift PageDown)', prevbot: 'Previous Bot', nextbot: 'Next Bot', openeditor: 'Open the session folder in your editor',
}
