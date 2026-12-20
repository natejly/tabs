/** The editor the owner picked last, remembered per device. */
export type EditorId = 'vscode' | 'cursor' | 'vscode-insiders' | 'vscodium' | 'trae' | 'windsurf' | 'zed' | 'xcode'
export const EDITORS: { id: EditorId; label: string }[] = [
  { id: 'vscode', label: 'VS Code' }, { id: 'cursor', label: 'Cursor' }, { id: 'vscode-insiders', label: 'VS Code Insiders' }, { id: 'vscodium', label: 'VSCodium' },
  { id: 'trae', label: 'Trae' }, { id: 'windsurf', label: 'Windsurf' }, { id: 'zed', label: 'Zed' }, { id: 'xcode', label: 'Xcode' },
]
const KEY = 'tabs.editor'
export const getEditor = (): EditorId => { try { const v = localStorage.getItem(KEY); return EDITORS.some((e) => e.id === v) ? (v as EditorId) : 'vscode' } catch { return 'vscode' } }
export const setEditor = (id: EditorId): void => { try { localStorage.setItem(KEY, id) } catch { /* private mode */ } }
export const openIn = (file: string, pos?: { line: number; column?: number }): Promise<unknown> => window.desktop.openInEditor(file, getEditor(), pos).catch(() => false)
