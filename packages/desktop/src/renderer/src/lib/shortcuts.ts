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
export const threadKeysLabel = (mac: boolean) => `${mac ? '⌘T' : 'Ctrl+T'} New tab (a web address, search, file or Library item) · ${mac ? '⌘W' : 'Ctrl+W'} close it · ${mac ? '⌘⇧T' : 'Ctrl+Shift+T'} reopen the last closed tab`

/** The Settings > Voice & shortcuts line for hiding the sidebar. */
export const sidebarKeyLabel = (mac: boolean) => `${mac ? '⌘B (or ⌘\\)' : 'Ctrl+B (or Ctrl+\\)'} hides or shows the sidebar (also View menu, ⌘K > Toggle sidebar, and the button beside the window controls)`

/** The agent ⌘<digit> opens, in sidebar order. */
export function agentForDigit(key: string, ids: string[]): string | undefined {
  return /^[1-9]$/.test(key) ? ids[Number(key) - 1] : undefined
}

/** Cheat sheet (the `?` modal): "Mod" is ⌘ on the Mac, Ctrl elsewhere; "Ctrl" is always Control. */
export const CHEAT_SHEET: { group: string; rows: [string, string][] }[] = [
  { group: 'Go to', rows: [
    ['Mod 1-9', 'Open the Nth Bot in the sidebar'], ['Mod Opt Up / Down', 'Previous / next Bot in the sidebar'], ['Mod K', 'Open anything (a Bot, an old thread, file, canvas or local page). Also creates things (type new), runs commands (> prefix) and searches chats, files and memory. Prefixes: @Bot, ? ask, / file, # old thread, > commands. Shift Enter opens beside, Opt Enter opens in the background, Tab changes the target'],
    ['Mod Shift E', 'Library tab'], ['Mod Shift I', 'Details tab'], ['Mod ,', 'Settings'], ['Ctrl 1-3', 'Chat, Library, Settings (Mac only)'],
  ] },
  { group: 'Tabs', rows: [
    ['Mod T / Mod N', 'New tab: type a web address or a search, or pick a Library file, a Bot screen, a coding session or a favorite; type > for commands'], ['Mod Shift T', 'Reopen the last closed tab (this Bot, up to 10)'],
    ['Mod W', 'Close the current tab (a file with unsaved changes asks). With no tabs left, the right pane hides: Chat only. First closes an open menu, dialog, Quick Look or expanded viewer'],
    ['Ctrl Tab / Ctrl Shift Tab', 'Next / previous tab, in strip order'], ['Mod Shift ] / Mod Shift [', 'Next / previous tab (same as Ctrl Tab)'], ['Mod [ / Mod ]', 'Back / forward in a web tab (nothing in other tabs)'],
    ['Mod Shift \\', 'Split the current tab with the previous one, or unsplit'], ['Mod F', 'Find in page (web tabs only)'], ['Mod L', 'Web tab: focus the address. Anywhere else: focus or leave the message box'], ['Mod Shift C', 'Start a coding session'],
  ] },
  { group: 'Layout', rows: [
    ['Mod Opt 1', 'Chat only: just the chat. Your tabs stay open, out of sight'], ['Mod Opt 2', 'Split: chat on one side, tabs on the other'], ['Mod Opt 3', 'Full: tabs fill the window; the chat opens from the Bot name'],
    ['Mod Shift B', 'Cycle Split, Full and Chat only'], ['Mod I', 'Chat only, and back to the layout you had'], ['Mod B / Mod \\', 'Hide or show the sidebar (bold wins inside a document editor or the message-body box)'],
  ] },
  { group: 'Chat', rows: [
    ['Mod Shift N', 'New note'], ['Mod Shift A', 'Jump to the approval card that is waiting (then Mod Enter approves, Esc says not now). Tab from an empty message box does the same'], ['Esc', 'Leave the message box'],
    ['Mod Shift M', 'Cycle Ask first, Auto and Act on its own in the message box (Plan first is Mod Shift P; Skip permissions is picked from the mode menu). Shift Tab only moves focus'], ['Mod .', 'Stop the current run (in every layout and in coding sessions)'], ['Mod Opt Shift .', 'Stop all'], ['Mod D', 'Dictate in the message box (again to insert, Esc cancels)'],
  ] },
  { group: 'Coding session (the tab in front)', rows: [
    ['/', 'Focus the message box (nothing typed in)'], ['Mod Shift A', 'Focus the pending request (Mod Enter approves, Esc says not now)'], ['Mod Shift .', 'Stop the current turn (the session stays)'],
    ['Mod Opt Left / Mod Opt Right', 'Previous / next coding session tab'], ['Mod Shift D', 'Open the diff'], ['Mod Shift O', 'Open the files'], ['Mod J', 'Show or hide the terminal docked under the tab, in this session\'s folder'], ['Mod Shift J', 'Open the terminal view (Dev mode only)'],
  ] },
  { group: 'Dev mode', rows: [['Mod Opt Shift D', 'Turn Dev mode on or off']] },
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
