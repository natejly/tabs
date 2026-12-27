import type { BotFile, Canvas, LibraryDocument, LibraryItem } from '@boathouse/protocol'
import type { PanelItem } from './panel'
import type { IconName } from '../components/icons'
import { fileIconOf } from './downloads'

export type LibraryRow = PanelItem & { updatedAt: number; agentId?: string; pinned?: boolean }
export interface LibraryFilter { kind: 'all' | 'canvas' | 'doc' | 'file'; agentId?: string; q?: string }

/** Docs + canvases + files merged, newest first. The Bot filter keeps canvases and files only (docs have no Bot). */
export function libraryRows(docs: LibraryDocument[], canvases: Omit<Canvas, 'html'>[], f: LibraryFilter, files: Omit<BotFile, 'text'>[] = []): LibraryRow[] {
  const q = f.q?.trim().toLowerCase()
  const rows: LibraryRow[] = []
  if (f.kind !== 'canvas' && f.kind !== 'file' && !f.agentId) for (const d of docs) rows.push({ type: 'doc', id: d.id, title: d.title, updatedAt: d.updatedAt })
  if (f.kind !== 'doc' && f.kind !== 'file') for (const c of canvases) {
    if (!f.agentId || c.agentId === f.agentId) rows.push({ type: 'canvas', id: c.id, title: c.title, version: c.version, updatedAt: c.updatedAt, agentId: c.agentId, ...(c.pinned ? { pinned: true } : {}) })
  }
  if (f.kind !== 'doc' && f.kind !== 'canvas') for (const x of files) {
    if (!f.agentId || x.agentId === f.agentId) rows.push({ type: 'file', id: x.id, title: x.name, version: x.version, kind: x.kind, updatedAt: x.updatedAt, agentId: x.agentId })
  }
  return rows.filter((r) => !q || r.title.toLowerCase().includes(q)).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt) // pinned canvases first
}

/** How a row opens: in the side panel, or outside the app for Google files. */
export const panelItemOf = (i: LibraryItem): PanelItem | undefined =>
  i.open ? { type: i.open.type, id: i.open.id, title: i.title, version: i.open.version, kind: i.open.fileKind } : undefined
/** Deleting goes to the owning plugin's own route; Google files are not ours to delete. */
export const deletable = (i: LibraryItem): boolean => !!i.open

const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
export type Tint = 'blue' | 'orange' | 'amber' | 'green' | 'purple' | 'red' | 'gray'
const TINT: Record<string, Tint> = { md: 'blue', txt: 'blue', docx: 'blue', doc: 'blue', html: 'orange', htm: 'orange', css: 'orange', zip: 'amber', json: 'amber', yaml: 'amber', yml: 'amber', xlsx: 'green', xls: 'green', csv: 'green', tsv: 'green', m4a: 'purple', mp3: 'purple', wav: 'purple', mp4: 'purple', mov: 'purple', m4v: 'purple', webm: 'purple', pdf: 'red', pptx: 'orange', ppt: 'orange', key: 'orange', png: 'purple', jpg: 'purple', jpeg: 'purple', gif: 'purple', webp: 'purple', svg: 'purple', heic: 'purple', avif: 'purple' }

/** The card's corner badge: the file extension (4 letters at most), or the kind for items with no extension. */
export function badgeOf(i: Pick<LibraryItem, 'kind' | 'title' | 'mime' | 'open'>): { label: string; tint: Tint } {
  if (i.open?.type === 'ui') return { label: 'WIDGET', tint: 'purple' }
  const ext = i.kind === 'google' ? '' : extOf(i.title)
  if (ext) return { label: ext.slice(0, 4).toUpperCase(), tint: TINT[ext] ?? 'gray' }
  if (i.kind === 'canvas') return { label: 'CANVAS', tint: 'orange' }
  if (i.kind === 'google') return { label: /spreadsheet/.test(i.mime ?? '') ? 'SHEET' : /presentation/.test(i.mime ?? '') ? 'SLIDES' : 'GDOC', tint: /spreadsheet/.test(i.mime ?? '') ? 'green' : 'blue' }
  return { label: i.kind === 'doc' ? 'DOC' : 'FILE', tint: i.kind === 'doc' ? 'blue' : 'gray' }
}
/** A file tab's icon slot: the badge colour (the Library's tint, so both agree) and its glyph (PDF has none: it spells itself). */
export const tabBadge = (name: string): { tint: Tint; glyph: IconName | null; ext: string } => { const ext = extOf(name); return { tint: TINT[ext] ?? 'gray', glyph: ext === 'pdf' ? null : fileIconOf(name), ext } }
/** The file name without its folder: `notes/plan.md` is `plan.md`. */
export const baseName = (title: string): string => title.split('/').pop() || title

/** The card's second line: the Bot it belongs to and the folder it sits in (a file keeps no record of the chat or task that made it); Google items name their account. */
export function sourceLine(i: Pick<LibraryItem, 'kind' | 'title' | 'author' | 'external' | 'open'>, bot?: string): string {
  if (i.kind === 'google') return i.external?.account ? `Google · ${i.external.account}` : 'Google'
  const folder = i.title.includes('/') ? i.title.slice(0, i.title.lastIndexOf('/')) : ''
  const parts = [bot, folder].filter(Boolean)
  if (parts.length) return parts.join(' · ')
  return i.open?.type === 'ui' ? 'Widget' : i.kind === 'canvas' ? 'Canvas' : i.kind === 'doc' ? 'Doc' : i.author === 'owner' ? 'Uploaded' : ''
}

/** "Untitled note.md", then "Untitled note 2.md"...: the first name not already taken (case-insensitive, like the file store). */
export function untitledNote(taken: Iterable<string>, dir = ''): string {
  const set = new Set([...taken].map((t) => t.toLowerCase()))
  const at = (n: string) => (dir ? `${dir}/${n}` : n)
  let name = 'Untitled note.md'
  for (let i = 2; set.has(at(name).toLowerCase()); i++) name = `Untitled note ${i}.md`
  return at(name)
}

/** Folders for the Library tree: drops empty `runs/` job folders (leftovers of script runs) and a `runs` left with nothing. Folders the owner made stay. */
export function hideEmptyRuns(folders: readonly string[], filePaths: readonly string[]): string[] {
  const used = filePaths.map((p) => p.toLowerCase())
  return folders.filter((f) => {
    const l = f.toLowerCase()
    return !/^runs(\/|$)/.test(l) || used.some((p) => p.startsWith(`${l}/`))
  })
}

/** Longest one folder name (a path segment) the New folder dialog takes; the card truncates, but the name still has to be readable in a path. */
export const FOLDER_NAME_MAX = 100

/** Why a New folder name will not do, in plain words, or null when it is fine. "a/b" makes nested folders: each part is checked on its own. */
export function folderNameError(raw: string): string | null {
  const name = raw.trim()
  if (!name) return null
  if (name.includes('\\')) return 'Use / between folder names, not a backslash.'
  if (name.startsWith('/')) return 'A folder path cannot start with a slash.'
  const parts = name.split('/')
  if (parts.some((x) => !x.trim())) return 'A folder name cannot be empty (check for a double or trailing slash).'
  if (parts.some((x) => x === '.' || x === '..')) return 'A folder name cannot be "." or "..".'
  const long = parts.find((x) => x.length > FOLDER_NAME_MAX)
  if (long) return `Use ${FOLDER_NAME_MAX} characters or fewer for each folder name (now ${long.length}).`
  return null
}

/** An existing folder that `name` would silently merge into because it differs only by letter case ("projects" vs "Projects"), or null. Checks each level of "a/b"; `folders` and `filePaths` are the Bot's tree. */
export function folderCaseCollision(name: string, folders: readonly string[], filePaths: readonly string[]): string | null {
  const known = new Set<string>(folders)
  for (const p of filePaths) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) known.add(parts.slice(0, i).join('/')) }
  const parts = name.trim().split('/')
  for (let i = 1; i <= parts.length; i++) {
    const want = parts.slice(0, i).join('/')
    if (known.has(want)) continue // the very same folder: nothing merges silently, it is just there
    const clash = [...known].find((k) => k.toLowerCase() === want.toLowerCase())
    if (clash) return clash
  }
  return null
}
