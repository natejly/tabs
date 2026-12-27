import type { LibraryItem } from '@boathouse/protocol'
import { libraryCategory, LIBRARY_CATEGORY_LABEL } from '@boathouse/protocol'
import { baseOf, dirOf } from './filetree'
import { hideEmptyRuns } from './library'
import { scoped } from './workspace'

/** The Library tab's two layouts: the thumbnail grid ("Grid") or a Finder-like folders-and-files list. */
export type LibraryView = 'canvas' | 'list'
const KEY = 'boathouse.libraryView'

export function loadLibraryView(): LibraryView {
  try { return localStorage.getItem(scoped(KEY)) === 'list' ? 'list' : 'canvas' } catch { return 'canvas' }
}
export function saveLibraryView(v: LibraryView): void {
  try { localStorage.setItem(scoped(KEY), v) } catch { /* private mode: the choice lasts this session */ }
}

export interface ListFolder { type: 'folder'; path: string; name: string; count: number; updatedAt: number }
export interface ListFile { type: 'file'; item: LibraryItem; name: string }
export type ListEntry = ListFolder | ListFile
type TreeLike = { folders: readonly string[]; files: readonly { path?: string; name: string; updatedAt?: number }[] }

/** The folder of a Library item: files keep their folder in the title (`notes/plan.md`); canvases, docs and Google items sit at the top. */
export const itemDir = (i: Pick<LibraryItem, 'title' | 'kind'>): string => (i.kind === 'google' ? '' : dirOf(i.title))

/**
 * What the List shows at `dir`: sub-folders first (A to Z), then the files there (A to Z).
 * `flat` (a search, a category or All Bots) lists every match with no folders, since a hit can live anywhere.
 */
export function listEntries(items: readonly LibraryItem[], tree: TreeLike | null, dir: string, flat: boolean): ListEntry[] {
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
  const file = (i: LibraryItem): ListFile => ({ type: 'file', item: i, name: baseOf(i.title) })
  if (flat) return items.map(file).sort((a, b) => byName(a.name, b.name))
  const paths = [...(tree?.files.map((f) => f.path ?? f.name) ?? []), ...items.map((i) => (itemDir(i) ? i.title : ''))].filter(Boolean)
  const known = new Set(hideEmptyRuns(tree?.folders ?? [], paths))
  for (const p of paths) { const parts = p.split('/'); for (let n = 1; n < parts.length; n++) known.add(parts.slice(0, n).join('/')) }
  const folders: ListFolder[] = []
  for (const f of known) {
    if (dirOf(f) !== dir) continue
    const inside = (tree?.files ?? []).filter((x) => (x.path ?? x.name).startsWith(`${f}/`))
    folders.push({ type: 'folder', path: f, name: baseOf(f), count: inside.length || items.filter((i) => i.title.startsWith(`${f}/`)).length, updatedAt: Math.max(0, ...inside.map((x) => x.updatedAt ?? 0)) })
  }
  const files = items.filter((i) => itemDir(i) === dir).map(file)
  return [...folders.sort((a, b) => byName(a.name, b.name)), ...files.sort((a, b) => byName(a.name, b.name))]
}

/** Breadcrumb segments for a folder path: `a/b` is `[a, a/b]`. */
export const crumbs = (dir: string): { name: string; path: string }[] => dir.split('/').filter(Boolean).map((name, i, all) => ({ name, path: all.slice(0, i + 1).join('/') }))

const KIND: Record<string, string> = { docx: 'Word document', doc: 'Word document', xlsx: 'Excel spreadsheet', xls: 'Excel spreadsheet', pptx: 'PowerPoint', ppt: 'PowerPoint', pdf: 'PDF document', md: 'Markdown', txt: 'Plain text', csv: 'CSV', json: 'JSON', html: 'HTML', png: 'PNG image', jpg: 'JPEG image', jpeg: 'JPEG image', gif: 'GIF image', webp: 'WebP image', svg: 'SVG image', heic: 'HEIC image', mp3: 'MP3 audio', m4a: 'Audio', wav: 'Audio', aac: 'Audio', flac: 'Audio', ogg: 'Audio', opus: 'Audio', aiff: 'Audio', mp4: 'Video', mov: 'Video', m4v: 'Video', webm: 'Video', mkv: 'Video', avi: 'Video' }
/** The Kind column: "Word document", "Folder", "Canvas"; else the category ("Code", "Images"). */
export function kindLabel(i: Pick<LibraryItem, 'kind' | 'title' | 'mime' | 'open'>): string {
  if (i.open?.type === 'ui') return 'Widget'
  if (i.kind === 'canvas') return 'Canvas'
  if (i.kind === 'google') return /spreadsheet/.test(i.mime ?? '') ? 'Google Sheet' : /presentation/.test(i.mime ?? '') ? 'Google Slides' : 'Google Doc'
  const ext = /\.([a-z0-9]+)$/i.exec(i.title)?.[1]?.toLowerCase() ?? ''
  const c = libraryCategory(i)
  return KIND[ext] ?? (c === 'other' ? (ext ? `${ext.toUpperCase()} file` : 'Document') : ext ? `${ext.toUpperCase()} ${LIBRARY_CATEGORY_LABEL[c].toLowerCase().replace(/s$/, '')}` : LIBRARY_CATEGORY_LABEL[c])
}
