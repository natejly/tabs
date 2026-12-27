// The one user-facing list of keyboard shortcuts: Settings > Shortcuts, the `?` sheet, the setup guide and the Bot's shortcuts skill all read it, so they cannot drift.
// Keys (the chords themselves) live in desktop/src/shared/appChords.ts; this is what each does, in words. Add a new shortcut's description here and nowhere else.

/** `[keys, what it does, short?]`: keys are alternatives split by " / "; a third element marks a starter (the setup guide's short list) and is its one-line text. "Mod" is ⌘ on the Mac, Ctrl elsewhere; "Ctrl" is always Control. */
export type ShortcutRow = [keys: string, desc: string, short?: string]
export const CHEAT_SHEET: { group: string; rows: ShortcutRow[] }[] = [
  { group: 'Go to', rows: [
    ['Mod 1-9', 'Open the Nth Bot in the sidebar, then the pinned sites', 'Open the Nth Bot or pinned site in the sidebar'], ['Mod Opt Up / Mod Opt Down', 'Previous / next Bot in the sidebar'], ['Mod K', 'Open anything (> for commands, @ a Bot, # a thread, ? to ask)', 'Open anything, or run a command'],
    ['Mod Shift E', 'Library tab'], ['Mod Shift J', 'Downloads'], ['Mod Shift I', 'Details tab'], ['Mod ,', 'Settings'], ['Ctrl 1-3', 'Chat, Library, Settings (Mac only)'],
  ] },
  { group: 'Tabs', rows: [
    ['Mod T / Mod N', 'New tab: an address or a search, > for commands, / for shortcuts', 'New tab: a web address, search, file or Bot screen'], ['Mod Shift T', 'Reopen the last closed tab'],
    ['Mod W', 'Close the current tab, or the open menu or dialog', 'Close the current tab'],
    ['Mod S', 'In a message box: stash the draft, or bring it back'],
    ['Mod Shift S', 'Settle the open coding session and show the next one'],
    ['Ctrl Tab / Ctrl Shift Tab', 'Next / previous tab'], ['Ctrl PageUp / Ctrl PageDown', 'Previous / next tab'], ['Mod Left / Mod Right', 'Previous / next tab (in a web tab: back / forward)'], ['Mod Shift ] / Mod Shift [', 'Next / previous tab'], ['Mod [ / Mod ]', 'Back / forward in a web tab'], ['Mod Y', 'History: the pages you visited'], ['Mod Opt A', 'Change theme'], ['Mod Opt Shift A', 'Cycle System, Light and Dark'], ['Mod Opt Shift T', 'Open the theme editor'], ['Mod Opt Shift R', 'Switch to a built-in theme (turns custom theme CSS off)'], ['Mod Opt N', 'New browser window'], ['Mod Opt O', 'Open this tab or chat in its own window'], ['Mod Opt Shift N', 'New private browser window'], ['Ctrl Shift PageUp / Ctrl Shift PageDown', 'Move the current tab left / right'],
    ['Mod Shift \\', 'Split the current tab with the previous one, or unsplit'], ['Mod Opt \\', 'Split right (up to four panes)'], ['Mod Opt Shift \\', 'Split down'], ['Mod Opt [ / Mod Opt ]', 'Focus the previous / next pane of a split'], ['Mod F', 'Find in the page, or in the chat'], ['Mod G / Mod Shift G', 'Web tab: next / previous find match'], ['Mod E', 'Web tab: search for the page selection'], ['Mod L', 'Web tab: focus the address; elsewhere: the message box'], ['Mod Shift C', 'Start a coding session', 'Start a coding session'],
  ] },
  { group: 'In a web tab (Chrome\'s keys)', rows: [
    ['Mod W', 'Close the tab; Mod Shift W closes the window'], ['Mod Opt Left / Mod Opt Right', 'Previous / next tab'], ['Mod 1-8 / Mod 9', 'Jump to tab 1-8 / the last tab'],
    ['Mod Shift A', 'Search tabs'], ['Mod Left / Mod Right', 'Back / forward (not in a text field)'],
    ['Mod D', 'Bookmark this page'], ['Mod Shift D', 'Bookmark every open page in a new folder'], ['Mod Shift B', 'Show or hide the bookmarks bar'], ['Mod Opt B', 'Bookmark manager'],
  ] },
  { group: 'Layout', rows: [
    ['Mod U / Mod Opt 1', 'Chat only: your tabs stay open, out of sight'], ['Mod I / Mod Opt 2', 'Split: the chat beside your tabs'], ['Mod O / Mod Opt 3', 'Full: tabs fill the window, the Bot\'s name opens the chat'],
    ['Mod Shift B', 'Cycle Split, Full and Chat only', 'Cycle Split, Full and Chat only'], ['Mod B / Mod \\', 'Hide or show the sidebar; ⌃⌘S does too on the Mac', 'Hide or show the sidebar'], ['Ctrl Mod S', 'Hide or show the sidebar (Mac only)'],
  ] },
  { group: 'Chat', rows: [
    ['Mod Shift N', 'New note'], ['Mod Shift A', 'Jump to the approval waiting; Mod Enter approves, Esc: not now', 'Jump to the approval waiting; Mod Enter approves'], ['Esc', 'Interrupt the running turn, or leave the message box'],
    ['Mod Shift M', 'Cycle Ask first, Auto and Act on its own', 'Cycle Ask first, Auto and Act on its own'], ['Mod Shift P', 'Plan first on or off'], ['Mod .', 'Stop the current run, also in coding sessions', 'Stop the current run'], ['Mod Opt Shift .', 'Stop all'],
    ['Ctrl Shift , / Ctrl Shift .', 'Lower / raise the thinking effort'], ['Up / Down', 'In an empty message box: bring back earlier messages'], ['Mod Shift V', 'Paste a long text inline, not as a file'],
  ] },
  { group: 'Coding session (the tab in front)', rows: [
    ['/', 'Focus the message box (nothing typed in)'], ['Mod Shift A', 'Jump to the request waiting; Mod Enter approves, Esc: not now'], ['Mod Shift .', 'Stop the current turn (the session stays)'],
    ['Mod Opt Left / Mod Opt Right', 'Previous / next coding session tab'], ['Mod Shift Up / Mod Shift Down', 'In the model picker: previous / next provider'], ['Mod Opt Shift 1-9', 'Run a project action (Settings > Claude Code > Actions)'], ['Mod Opt P', 'Pin or unpin the open session'], ['Mod Opt C', "Copy the open session's pull request link"], ['Mod Opt K', "Copy the open session's pull request number"], ['Mod Opt T', "New coding task in the open session's worktree"], ['Mod Shift X', 'In the start box: a new worktree or the current checkout'], ['Mod Z', 'In the Sessions list: undo the last change (for 5 seconds)'], ['Esc', 'In the side panel: back to the message box'], ['B / S / F / D / T', 'In the + menu: Browser, Side chat, Files, Diff, Terminal'], ['Mod Shift D', 'Open the diff'], ['Mod Shift O', 'Open the files'], ['Mod P', 'Go to file'], ['Mod Shift F', 'Search in files'], ['Mod J', 'Show or hide the terminal under the tab'], ['Mod Shift J', 'Open the terminal view (Dev mode only)'],
    ['Ctrl Shift A / Ctrl Shift Home / Ctrl Shift End', 'In a terminal: select all / start / end (on the Mac Cmd A, Cmd Shift Home / End)'],
    ['Ctrl Alt [ / Ctrl Alt ]', 'Previous / next terminal (on the Mac Cmd Shift [ and ])'],
    ['Ctrl Shift C / Ctrl Shift V', 'In a terminal off the Mac: copy the selection / paste'],
  ] },
  { group: 'Dev mode', rows: [['Mod Opt Shift D', 'Turn Dev mode on or off']] },
  { group: 'Read and scroll (nothing typed in)', rows: [
    ['Up / W, Down / S', 'Scroll a line'], ['Space, Shift Space', 'Page down, page up'], ['Opt Up / Opt Down', 'Previous / next message'],
  ] },
  { group: 'Lists (nothing typed in)', rows: [['J / K', 'Next / previous item'], ['Enter', 'Open the item'], ['Backspace', 'Back'], ['?', 'This list']] },
  { group: 'Regions (sidebar, chat)', rows: [
    ['Left / Right', 'Move to the region on the left / right (not in text)'],
    ['Up / Down', 'Previous / next Bot, chat or item in the sidebar'], ['Home / End', 'First / last item'],
    ['F6 / Shift F6', 'Move focus to the next / previous area'], ['F2', 'Rename the focused Bot, crew or pinned site'], ['Shift F10', 'Open the context menu of the focused item'], ['Mod Shift Enter', 'Send the message in the box and go to the next Bot'],
  ] },
]

/** Descriptions name chords as "Mod N": show them as ⌘N (Ctrl+N off the Mac), like the key chips beside them. */
export const cheatText = (d: string, mac: boolean): string => d.replace(/\bMod (Shift |Opt )*([^\s,.;)]+)/g, (_m, _x, _k) => _m.replace(/Mod /, mac ? '⌘' : 'Ctrl+').replace(/Shift /g, mac ? '⇧' : 'Shift+').replace(/Opt /g, mac ? '⌥' : 'Alt+'))

/** One chord for a key cap: "Mod Shift A" is "⌘ ⇧ A" on the Mac, "Ctrl Shift A" elsewhere. */
export const cheatKeys = (k: string, mac: boolean): string => k.replace(/\bMod\b/g, mac ? '⌘' : 'Ctrl').replace(/\bOpt\b/g, mac ? '⌥' : 'Alt').replace(/\bShift\b/g, mac ? '⇧' : 'Shift').replace(/\bCtrl\b/g, mac ? '⌃' : 'Ctrl')

/** Keys for running text: "⌘⇧A" on the Mac, "Ctrl+Shift+A" elsewhere (alternatives stay split by " / "). */
export const keysText = (k: string, mac: boolean): string => cheatKeys(k, mac).replace(mac ? /([⌘⌥⇧⌃]) (?=\S)/g : /\b(Ctrl|Alt|Shift) (?=\S)/g, mac ? '$1' : '$1+')

/** The setup guide's short list: rows that carry a short text. */
export const STARTER_SHORTCUTS = (): { keys: string; text: string }[] => CHEAT_SHEET.flatMap((g) => g.rows.flatMap(([keys, , text]) => (text ? [{ keys, text }] : [])))
