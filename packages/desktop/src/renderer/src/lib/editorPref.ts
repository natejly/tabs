import { useEffect, useState } from 'react'

/** The editor the owner picked last, remembered per device. */
export type EditorId = string
/** Every editor the picker knows, in menu order; the menu shows only the ones installed here (plus the chosen one). */
export const EDITORS: { id: EditorId; label: string }[] = [
  { id: 'vscode', label: 'VS Code' }, { id: 'cursor', label: 'Cursor' }, { id: 'vscode-insiders', label: 'VS Code Insiders' }, { id: 'vscodium', label: 'VSCodium' },
  { id: 'trae', label: 'Trae' }, { id: 'windsurf', label: 'Windsurf' }, { id: 'kiro', label: 'Kiro' }, { id: 'antigravity', label: 'Antigravity' }, { id: 'devin', label: 'Devin' }, { id: 'zed', label: 'Zed' }, { id: 'xcode', label: 'Xcode' },
  { id: 'idea', label: 'IntelliJ IDEA' }, { id: 'aqua', label: 'Aqua' }, { id: 'clion', label: 'CLion' }, { id: 'datagrip', label: 'DataGrip' }, { id: 'dataspell', label: 'DataSpell' }, { id: 'goland', label: 'GoLand' },
  { id: 'phpstorm', label: 'PhpStorm' }, { id: 'pycharm', label: 'PyCharm' }, { id: 'rider', label: 'Rider' }, { id: 'rubymine', label: 'RubyMine' }, { id: 'rustrover', label: 'RustRover' }, { id: 'webstorm', label: 'WebStorm' },
]
const KEY = 'tabs.editor'
export const getEditor = (): EditorId => { try { const v = localStorage.getItem(KEY); return EDITORS.some((e) => e.id === v) ? (v as EditorId) : 'vscode' } catch { return 'vscode' } }
export const setEditor = (id: EditorId): void => { try { localStorage.setItem(KEY, id) } catch { /* private mode */ } }
export const openIn = (file: string, pos?: { line: number; column?: number }): Promise<unknown> => window.desktop.openInEditor(file, getEditor(), pos).catch(() => false)

let installed: Promise<string[] | null> | undefined
/** Ids of the editors found on this computer; null when the host cannot say (show them all). Asked once. */
export const loadInstalledEditors = (): Promise<string[] | null> => (installed ??= (typeof window.desktop?.installedEditors === 'function' ? window.desktop.installedEditors().catch(() => null) : Promise.resolve(null)))
/** The picker's choices: what is installed (all when unknown), always including the current pick. */
export function useEditorChoices(cur: EditorId): { id: EditorId; label: string }[] {
  const [ids, setIds] = useState<string[] | null>(null)
  useEffect(() => { let dead = false; void loadInstalledEditors().then((l) => { if (!dead) setIds(l) }); return () => { dead = true } }, [])
  return ids === null ? EDITORS : EDITORS.filter((e) => e.id === cur || ids.includes(e.id))
}

/** The ssh address the owner gave for a computer ("me@box.local"), per machine id. Nothing is guessed: with none, the remote open says "No SSH route". */
const SSH_KEY = 'tabs.sshHosts'
const readHosts = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(SSH_KEY) ?? '{}') as Record<string, string> } catch { return {} } }
export const getSshHost = (machineId: string): string | undefined => { const h = readHosts()[machineId]; return typeof h === 'string' && h ? h : undefined }
export const setSshHost = (machineId: string, host: string): void => { try { const m = readHosts(); if (host) m[machineId] = host; else delete m[machineId]; localStorage.setItem(SSH_KEY, JSON.stringify(m)) } catch { /* private mode */ } }
