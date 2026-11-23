import { APP_CHORDS } from '../../../shared/appChords'

/** ⌘ shortcut badge labels, derived from the one chord list (shared/appChords.ts). Elements opt in with data-shortcut="<id>"; ⌘1-9 are `agent:1`..`agent:9`. */
export const SHORTCUTS: Record<string, { key: string; shift?: boolean }> = Object.fromEntries(
  Object.entries(APP_CHORDS).filter(([, c]) => c.startsWith('Mod+') && !c.includes('Alt+')).map(([id, c]) => [id, { key: c.split('+').pop()!.toUpperCase(), ...(c.includes('Shift+') ? { shift: true } : {}) }]),
)

/** Badge text for a registry id ("I", "⇧T", "3"), or null when unknown. */
export function shortcutLabel(id: string): string | null {
  const n = /^agent:([1-9])$/.exec(id)?.[1]
  if (n) return n
  const s = SHORTCUTS[id]
  return s ? (s.shift ? '⇧' : '') + s.key : null
}

/** The Settings > Voice & shortcuts line for the thread keys. */
export const threadKeysLabel = (mac: boolean) => `${mac ? '⌘T' : 'Ctrl+T'} New tab (a web address, search, file or Library item) · ${mac ? '⌘W' : 'Ctrl+W'} close it`

/** The Settings > Voice & shortcuts line for hiding the sidebar. */
export const sidebarKeyLabel = (mac: boolean) => `${mac ? '⌘\\' : 'Ctrl+\\'} and ⌘B both hide or show the sidebar (also View menu, ⌘N > Toggle sidebar, and the button beside the window controls)`

/** The agent ⌘<digit> opens, in sidebar order. */
export function agentForDigit(key: string, ids: string[]): string | undefined {
  return /^[1-9]$/.test(key) ? ids[Number(key) - 1] : undefined
}

/** Cheat sheet (the `?` modal): "Mod" is ⌘ on the Mac, Ctrl elsewhere; "Ctrl" is always Control. */
export const CHEAT_SHEET: { group: string; rows: [string, string][] }[] = [
  { group: 'Go to', rows: [
    ['Mod 1-9', 'Open the Nth Bot in the sidebar'], ['Mod F / Mod K', 'Open anything (same as Mod N)'], ['Ctrl 1-3', 'Chat, Library, Settings'],
    ['Mod Shift E', 'Library'], ['Mod ,', 'Settings'], ['Ctrl Tab / Ctrl Shift Tab', 'Recent Bots, back and forth'], ['Mod Opt Up / Down', 'Previous / next Bot in the sidebar'],
  ] },
  { group: 'Create and act', rows: [
    ['Mod T', 'New tab: type a web address or a search, or pick a Library file, a Bot screen, a coding session or a favorite; type > for commands'], ['Mod N', 'Open anything on the Stage: a Bot, an old thread, file, canvas or local page. Also creates things (type new), runs commands (> prefix) and searches chats, files and memory. Prefixes: @Bot, ? ask, / file, # old thread, > commands. Shift Enter opens beside, Opt Enter opens in the background, Tab changes the target'], ['Mod W', 'Close the current item on the Stage (a file with unsaved changes asks), then hide the Stage. First closes an open menu, dialog, Quick Look or expanded viewer'], ['Mod [ / ]', 'Previous / next item on the Stage'], ['Mod Shift \\', 'Split the current tab with the previous one, or unsplit'], ['Ctrl Tab', 'Most recent item on the Stage'], ['Mod Shift N', 'New note'], ['Mod L', 'Focus or leave the message box'], ['Mod Shift A', 'Jump to the approval card that is waiting (then Mod Enter approves, Esc says not now). Tab from an empty message box does the same'], ['Esc', 'Leave the message box'], ['Mod Shift M', 'Cycle Ask first, Auto and Act on its own in the message box (Plan first is Mod Shift P; Skip permissions is picked from the mode menu). Shift Tab only moves focus'], ['Mod .', 'Stop the current run (in every mode, Focus page and coding sessions included)'], ['Mod J', 'Focus page: bring the chat over the page and back'], ['Mod Opt Shift .', 'Stop all'], ['Mod D', 'Dictate in the message box (again to insert, Esc cancels)'],
  ] },
  { group: 'Coding session (the tab in front)', rows: [
    ['/', 'Focus the message box (nothing typed in)'], ['Mod Shift A', 'Focus the pending request (Mod Enter approves, Esc says not now)'], ['Mod Shift .', 'Stop the current turn (the session stays)'],
    ['Mod Opt Left / Mod Opt Right', 'Previous / next coding session tab'], ['Mod Shift D', 'Open the diff'], ['Mod Shift O', 'Open the files'], ['Mod Shift J', 'Open the terminal (Dev mode only)'],
  ] },
  { group: 'Panels', rows: [['Mod B / Mod \\', 'Hide or show the sidebar (two chords for the same thing)'], ['Mod I', 'Show or hide the side panel (Details, pages, Computer, Library)'], ['Mod Shift T', 'Dev mode']] },
  { group: 'Read and scroll (nothing typed in)', rows: [
    ['Up / W, Down / S', 'Scroll a line'], ['Space, Shift Space', 'Page down, page up'], ['Opt Up / Opt Down', 'Previous / next message'],
  ] },
  { group: 'Lists (nothing typed in)', rows: [['J / K', 'Next / previous item'], ['Enter', 'Open the item'], ['Backspace', 'Back'], ['?', 'This list']] },
  { group: 'Regions (sidebar, chat)', rows: [
    ['Left / Right', 'Move to the region on the left / right (not in text)'], ['Mod Left / Mod Right', 'Same, also from an empty message box; with text it moves the caret'],
    ['Up / Down', 'Previous / next Bot, chat or item in the sidebar'], ['Home / End', 'First / last item'],
  ] },
]

/** Cheat sheet descriptions name chords as "Mod N": show them as ⌘N (Ctrl+N off the Mac), like the key chips beside them. */
export const cheatText = (d: string, mac: boolean): string => d.replace(/\bMod (Shift |Opt )*([^\s,.;)]+)/g, (_m, _x, _k) => _m.replace(/Mod /, mac ? '⌘' : 'Ctrl+').replace(/Shift /g, mac ? '⇧' : 'Shift+').replace(/Opt /g, mac ? '⌥' : 'Alt+'))
