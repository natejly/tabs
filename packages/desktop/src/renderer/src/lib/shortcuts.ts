/** ⌘ shortcut registry: the single source for badge labels. Elements opt in with data-shortcut="<id>"; ⌘1-9 are `agent:1`..`agent:9`. */
export const SHORTCUTS: Record<string, { key: string; shift?: boolean }> = {
  new: { key: 'N' },
  settings: { key: ',' },
  stop: { key: '.' },
  details: { key: 'I' },
  dev: { key: 'T', shift: true },
  files: { key: 'E', shift: true },
  newnote: { key: 'N', shift: true },
  composer: { key: 'L' },
  sidebar: { key: 'B' },
  hidesidebar: { key: '\\' },
  find: { key: 'F' },
  thread: { key: 'T' },
}

/** Badge text for a registry id ("I", "⇧T", "3"), or null when unknown. */
export function shortcutLabel(id: string): string | null {
  const n = /^agent:([1-9])$/.exec(id)?.[1]
  if (n) return n
  const s = SHORTCUTS[id]
  return s ? (s.shift ? '⇧' : '') + s.key : null
}

/** The Settings > Voice & shortcuts line for the thread keys. */
export const threadKeysLabel = (mac: boolean) => `${mac ? '⌘T' : 'Ctrl+T'} new tab (pick a Bot, browser, file, canvas or page) · ${mac ? '⌘W' : 'Ctrl+W'} close it (a thread is kept as Archived, found in ⌘T and ⌘N, Undo in the toast)`

/** The Settings > Voice & shortcuts line for hiding the sidebar. */
export const sidebarKeyLabel = (mac: boolean) => `${mac ? '⌘\\' : 'Ctrl+\\'} hides or shows the sidebar (also View menu, ⌘N > Toggle sidebar, and the button beside the window controls)`

/** The agent ⌘<digit> opens, in sidebar order. */
export function agentForDigit(key: string, ids: string[]): string | undefined {
  return /^[1-9]$/.test(key) ? ids[Number(key) - 1] : undefined
}

/** Cheat sheet (the `?` modal): "Mod" is ⌘ on the Mac, Ctrl elsewhere; "Ctrl" is always Control. */
export const CHEAT_SHEET: { group: string; rows: [string, string][] }[] = [
  { group: 'Go to', rows: [
    ['Mod 1-9', 'Focus tab (pane when split) n; past the last tab, open the Nth Bot in the sidebar'], ['Mod F', 'Open anything (same as Mod N)'], ['Ctrl 1-3 (Mac)', 'Chat, Files, Settings'],
    ['Mod Shift E', 'Files'], ['Mod ,', 'Settings'], ['Ctrl Tab / Ctrl Shift Tab', 'Recent Bots, back and forth'], ['Mod Opt Up / Down', 'Previous / next Bot in the sidebar'],
  ] },
  { group: 'Create and act', rows: [
    ['Mod T', 'New tab: a blank page to pick a Bot (new thread), browser, file, canvas or local page. New thread with a Bot is also in the Mod N box'], ['Mod N', 'Open anything as a tab: a Bot, thread, file, canvas or local page. Also creates things (type new), runs commands (> prefix) and searches chats, files and memory. Prefixes: @Bot, ? ask, / file, # thread, > commands. Shift Enter splits right, Opt Enter opens in the background, Tab changes the target'], ['Mod W', 'Close the tab (a thread is kept as Archived, found in Mod T and Mod N; Undo in the toast; a file with unsaved changes asks). First closes an open menu, dialog, Quick Look or expanded viewer; in split screen it closes the focused tile'], ['Mod Shift [ / ]', 'Previous / next tab'], ['Mod Shift N', 'New note'], ['Mod L', 'Focus or leave the message box'], ['Esc', 'Leave the message box'], ['Shift Tab / Mod Shift M', 'Cycle Auto, Plan, Skip permissions (asks first) and Normal in the message box'], ['Mod .', 'Stop the current run'], ['Mod Opt Shift .', 'Stop all'], ['Mod D', 'Dictate in the message box (again to insert, Esc cancels)'],
  ] },
  { group: 'Panels', rows: [['Mod B', 'Widen or narrow the sidebar'], ['Mod \\', 'Hide or show the sidebar'], ['Mod I', 'Show or hide the details panel'], ['Mod Shift T', 'Dev mode']] },
  { group: 'Read and scroll (nothing typed in)', rows: [
    ['Up / W, Down / S', 'Scroll a line'], ['Space, Shift Space', 'Page down, page up'], ['Opt Up / Opt Down', 'Previous / next message'],
  ] },
  { group: 'Lists (nothing typed in)', rows: [['J / K', 'Next / previous item'], ['Enter', 'Open the item'], ['Backspace', 'Back'], ['?', 'This list']] },
  { group: 'Regions (sidebar, chats, details panel)', rows: [
    ['Left / Right', 'Move to the region on the left / right (not in text)'], ['Mod Left / Mod Right', 'Same, also from an empty message box; with text it moves the caret'],
    ['Up / Down', 'Previous / next Bot, chat or item in the sidebar and details panel'], ['Home / End', 'First / last item'],
    ['Left / Right in the details panel', 'Switch its tabs'], ['Mod Left / Mod Right in the details panel', 'Switch its tabs, even while typing'],
  ] },
  { group: 'Split screen', rows: [['Mod Opt arrows, Mod Opt 1-9', 'Move between tiles'], ['Mod Left / Mod Right', 'Focus tile left / right, then the sidebar or panel at the edges'], ['Mod Opt X / Mod W', 'Close the tile']] },
]
