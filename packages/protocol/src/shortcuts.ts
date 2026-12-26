// The one user-facing list of keyboard shortcuts: Settings > Shortcuts, the `?` sheet, the setup guide and the Bot's shortcuts skill all read it, so they cannot drift.
// Keys (the chords themselves) live in desktop/src/shared/appChords.ts; this is what each does, in words. Add a new shortcut's description here and nowhere else.

/** `[keys, what it does, short?]`: keys are alternatives split by " / "; a third element marks a starter (the setup guide's short list) and is its one-line text. "Mod" is ⌘ on the Mac, Ctrl elsewhere; "Ctrl" is always Control. */
export type ShortcutRow = [keys: string, desc: string, short?: string]
export const CHEAT_SHEET: { group: string; rows: ShortcutRow[] }[] = [
  { group: 'Go to', rows: [
    ['Mod 1-9', 'Open the Nth Bot in the sidebar, then the pinned sites', 'Open the Nth Bot or pinned site in the sidebar'], ['Mod Opt Up / Mod Opt Down', 'Previous / next Bot in the sidebar'], ['Mod K', 'Open anything (a Bot, an old thread, file, canvas or local page). Also creates things (type new), runs commands (> prefix) and searches chats, files and memory. Prefixes: @Bot, ? ask, / file, # old thread, > commands. Shift Enter opens beside, Opt Enter opens in the background, Tab changes the target', 'Open anything, or run a command'],
    ['Mod Shift E', 'Library tab'], ['Mod Shift J', 'Downloads page: every download, newest first, with search and Clear all (inside a coding tab this opens its terminal view instead)'], ['Mod Shift I', 'Details tab'], ['Mod ,', 'Settings'], ['Ctrl 1-3', 'Chat, Library, Settings (Mac only; Ctrl 4-9 stay with a web page)'],
  ] },
  { group: 'Tabs', rows: [
    ['Mod T / Mod N', 'New tab: type a web address or a search, or pick a Library file, a Bot screen, a coding session or a favorite; type > for commands, or / for shortcuts (/c coding session, /t terminal, /l Library, /comp the Bot\'s computer)', 'New tab: a web address, search, file or Bot screen'], ['Mod Shift T', 'Reopen the last closed tab (this Bot, up to 10)'],
    ['Mod W', 'Close the current tab (a file with unsaved changes asks). With no tabs left, the right pane hides: Chat only. First closes an open menu, dialog, Quick Look or expanded viewer', 'Close the current tab'],
    ['Mod S', 'In a message box: stash the draft with its files; in an empty box bring the stash back (a count button lists them)'],
    ['Mod Shift S', 'Settle the open coding session and show the next one (it stays in Settled until a new message)'],
    ['Ctrl Tab / Ctrl Shift Tab', 'Next / previous tab, in strip order'], ['Ctrl PageUp / Ctrl PageDown', 'Previous / next tab (same as Ctrl Tab)'], ['Mod Left / Mod Right', 'Previous / next tab (same as Ctrl Tab); in a text field with text it moves the caret. In a web tab: Back / forward instead'], ['Mod Shift ] / Mod Shift [', 'Next / previous tab (same as Ctrl Tab)'], ['Mod [ / Mod ]', 'Back / forward in a web tab (nothing in other tabs)'], ['Mod Y', 'History: the pages you visited'], ['Mod Opt A', 'Change theme'], ['Mod Opt Shift A', 'Cycle the mode (System, Light, Dark)'], ['Mod Opt Shift T', 'Open the theme editor'], ['Mod Opt Shift R', 'Switch to a built-in theme (turns custom theme CSS off)'], ['Mod Opt N', 'New browser window'], ['Mod Opt O', 'Open this tab or chat in its own window'], ['Mod Opt Shift N', 'New private browser window'], ['Ctrl Shift PageUp / Ctrl Shift PageDown', 'Move the current tab left / right in the strip'],
    ['Mod Shift \\', 'Split the current tab with the previous one, or unsplit'], ['Mod Opt \\', 'Split right: add an empty pane beside the current one (up to four panes)'], ['Mod Opt Shift \\', 'Split below: add an empty pane under the current one'], ['Mod Opt [ / Mod Opt ]', 'Focus the previous / next pane of a split'], ['Mod F', 'Find in page (web tabs), or in the whole thread (chat)'], ['Mod G / Mod Shift G', 'Web tab: next / previous find match'], ['Mod E', 'Web tab: search for the page selection'], ['Mod L', 'Web tab: focus the address. Anywhere else: focus or leave the message box'], ['Mod Shift C', 'Start a coding session', 'Start a coding session'],
  ] },
  { group: 'In a web tab (Chrome\'s keys)', rows: [
    ['Mod W', 'Close the tab; the last tab closes the window. Mod Shift W closes the window'], ['Mod Opt Left / Mod Opt Right', 'Previous / next tab (in a coding session tab these switch sessions)'], ['Mod 1-8 / Mod 9', 'Jump to tab 1-8 / the last tab (in the chat these open the Nth Bot)'],
    ['Mod Shift A', 'Search tabs (in the chat this jumps to the approval waiting)'], ['Mod Left / Mod Right', 'Back / forward (not in a text field; mirrored in a right-to-left window)'],
    ['Mod D', 'Bookmark this page (the star)'], ['Mod Shift D', 'Bookmark every open page in a new folder'], ['Mod Shift B', 'Show or hide the bookmarks bar (elsewhere it cycles the layout)'], ['Mod Opt B', 'Bookmark manager'],
  ] },
  { group: 'Layout', rows: [
    ['Mod U / Mod Opt 1', 'Switch to Chat only: just the chat. Your tabs stay open, out of sight'], ['Mod I / Mod Opt 2', 'Switch to Split: chat on one side, tabs on the other. Pressing it again does nothing'], ['Mod O / Mod Opt 3', 'Switch to Full: tabs fill the window. Hover the Bot tab or the Bot name (or Mod L) to bring the chat out. Pressing it again does nothing'],
    ['Mod Shift B', 'Cycle Split, Full and Chat only', 'Cycle Split, Full and Chat only'], ['Mod B / Mod \\', 'Hide or show the sidebar; ⌃⌘S does too on the Mac (bold wins inside a document editor or the message-body box)', 'Hide or show the sidebar'], ['Ctrl Mod S', 'Hide or show the sidebar (macOS key; the View menu shows Mod B)'],
  ] },
  { group: 'Chat', rows: [
    ['Mod Shift N', 'New note'], ['Mod Shift A', 'Jump to the approval card that is waiting (then Mod Enter approves, Esc says not now). Tab from an empty message box does the same', 'Jump to the approval waiting; Mod Enter approves'], ['Esc', 'Leave the message box; while a turn is running, interrupt it instead (the text stays)'],
    ['Mod Shift M', 'Cycle Ask first, Auto and Act on its own in the message box (Plan first is Mod Shift P; Skip permissions is picked from the mode menu). Shift Tab only moves focus', 'Cycle Ask first, Auto and Act on its own'], ['Mod .', 'Stop the current run (in every layout and in coding sessions)', 'Stop the current run'], ['Mod Opt Shift .', 'Stop all'],
    ['Ctrl Shift , / Ctrl Shift .', 'Lower / raise the thinking effort of the model in the message box'], ['Up / Down', 'In an empty message box: recall your earlier messages in this chat, newest first (Down walks back to your draft)'], ['Mod Shift V', 'Paste a long text inline instead of as a file attachment'],
  ] },
  { group: 'Coding session (the tab in front)', rows: [
    ['/', 'Focus the message box (nothing typed in)'], ['Mod Shift A', 'Focus the pending request (Mod Enter approves, Esc says not now)'], ['Mod Shift .', 'Stop the current turn (the session stays)'],
    ['Mod Opt Left / Mod Opt Right', 'Previous / next coding session tab'], ['Mod Shift Up / Mod Shift Down', 'In the model picker: previous / next provider'], ['Mod Opt Shift 1-9', 'Run a project action you gave that key (Settings > Claude Code > Actions)'], ['Mod Opt P', 'Pin or unpin the open session'], ['Mod Opt C', "Copy the open session's pull request link"], ['Mod Opt K', "Copy the open session's pull request number"], ['Mod Opt T', "New coding task in the open session's worktree"], ['Mod Shift X', 'In the coding start box: switch between a new worktree and the current checkout'], ['Mod Z', 'In the Sessions list: undo the last pin, settle or group change (for 5 seconds)'], ['Esc', 'In the panel beside a coding session: back to the message box'], ['B / S / F / D / T', 'In the session\'s + menu or empty panel: Browser, Side chat, Files, Diff, Terminal'], ['Mod Shift D', 'Open the diff'], ['Mod Shift O', 'Open the files'], ['Mod P', 'Go to file: fuzzy-find a file in the session folder and open it'], ['Mod Shift F', 'Search in files: find text in the session folder (match case, whole word, regular expression)'], ['Mod J', 'Show or hide the terminal docked under the tab, in this session\'s folder'], ['Mod Shift J', 'Open the terminal view (Dev mode only)'],
    ['Ctrl Shift A / Ctrl Shift Home / Ctrl Shift End', 'In a terminal: select all output, jump to the start, jump to the latest (on the Mac Cmd A and Cmd Shift Home / End). Shift PageUp / PageDown pages'],
    ['Ctrl Alt [ / Ctrl Alt ]', 'In a terminal off the Mac: previous / next terminal (on the Mac Cmd Shift [ and ])'],
    ['Ctrl Shift C / Ctrl Shift V', 'In a terminal off the Mac: copy the selection / paste. Other Ctrl letters go to the shell, while Ctrl Shift and Ctrl Alt app chords (Ctrl Shift E, Ctrl Shift T, Ctrl Alt Up) still reach the app'],
  ] },
  { group: 'Dev mode', rows: [['Mod Opt Shift D', 'Turn Dev mode on or off']] },
  { group: 'Read and scroll (nothing typed in)', rows: [
    ['Up / W, Down / S', 'Scroll a line'], ['Space, Shift Space', 'Page down, page up'], ['Opt Up / Opt Down', 'Previous / next message'],
  ] },
  { group: 'Lists (nothing typed in)', rows: [['J / K', 'Next / previous item'], ['Enter', 'Open the item'], ['Backspace', 'Back'], ['?', 'This list']] },
  { group: 'Regions (sidebar, chat)', rows: [
    ['Left / Right', 'Move to the region on the left / right (not in text)'],
    ['Up / Down', 'Previous / next Bot, chat or item in the sidebar'], ['Home / End', 'First / last item'],
    ['F6 / Shift F6', 'Move focus to the next / previous area: sidebar, chat, each pane and side panel, so a coding session\'s message box and the panel beside it (also from a web page)'], ['F2', 'Rename the focused Bot, crew or pinned site'], ['Shift F10', 'Open the context menu of the focused item'], ['Mod Shift Enter', 'Send the message in the box and go to the next Bot'],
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
