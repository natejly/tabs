// Default keys of the coding session tab and its thread list. They live in the keybinding rules like every other command, but are scoped: only the session tab (tab/keys.ts) and the list
// (sessions/jumpKeys.ts) read them, so they are never app chords (not the menu's, not taken from a web page).
const HOST_MAC = typeof navigator !== 'undefined' ? /Mac/.test(navigator.platform) : typeof process !== 'undefined' && process.platform === 'darwin'

export const codeDefaults = (mac: boolean): Record<string, string> => ({
  'code:composer': '/', 'code:ask': 'Mod+Shift+A', 'code:stop': 'Mod+Shift+.', 'code:prev': 'Mod+Alt+ArrowLeft', 'code:next': 'Mod+Alt+ArrowRight', 'code:diff': 'Mod+Shift+D',
  'code:dock': 'Mod+J', 'code:terminal': 'Mod+Shift+J', 'code:findfile': 'Mod+P', 'code:search': 'Mod+Shift+F', 'code:model': 'Mod+Shift+K', 'code:effort': 'Mod+Alt+E',
  'code:effort-': mac ? 'Ctrl+Shift+,' : 'Mod+Alt+,', 'code:effort+': mac ? 'Ctrl+Shift+.' : 'Mod+Alt+.', 'code:branch': 'Mod+Alt+B', 'code:files': 'Mod+Shift+O',
  'code:prevthread': 'Mod+Alt+ArrowUp', 'code:nextthread': 'Mod+Alt+ArrowDown',
})
export const CODE_CHORDS = codeDefaults(HOST_MAC)
export const CODE_WHEN: Record<string, string> = { 'code:composer': '!typing' }
/** No key until the owner picks one. */
export const CODE_UNBOUND: Record<string, string> = { 'code:retitle': 'Coding session: regenerate the title', 'code:unread': 'Coding session: mark read or unread' }
export const CODE_LABELS: Record<string, string> = {
  'code:composer': 'Coding session: focus the message box', 'code:ask': 'Coding session: focus the pending request', 'code:stop': 'Coding session: stop the current turn', 'code:prev': 'Coding session: previous session tab', 'code:next': 'Coding session: next session tab',
  'code:diff': 'Coding session: open the diff', 'code:dock': 'Coding session: show or hide the terminal', 'code:terminal': 'Coding session: open the terminal', 'code:findfile': 'Coding session: go to file', 'code:search': 'Coding session: search in files',
  'code:model': 'Coding session: choose the model', 'code:effort': 'Coding session: choose the effort', 'code:effort-': 'Coding session: lower the effort', 'code:effort+': 'Coding session: raise the effort', 'code:branch': 'Coding session: switch branch', 'code:files': 'Coding session: open the files',
  'code:prevthread': 'Coding list: previous session', 'code:nextthread': 'Coding list: next session',
}
export const isCodeCommand = (id: string): boolean => id.startsWith('code:')

/** A chord as the owner reads it: "⌘⇧D" on a Mac, "Ctrl+Shift+D" elsewhere. */
export const chordLabel = (chord: string, mac: boolean): string => {
  const c = chord.replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('Enter', '↵')
  return mac ? c.replace('Mod+', '⌘').replace('Ctrl+', '⌃').replace('Alt+', '⌥').replace('Shift+', '⇧') : c.replace('Mod+', 'Ctrl+')
}
