import type { BotFile, Canvas, LibraryDocument, LibraryItem } from '@boathouse/protocol'
import type { PanelItem } from './panel'

export type LibraryRow = PanelItem & { updatedAt: number; agentId?: string }
export interface LibraryFilter { kind: 'all' | 'canvas' | 'doc' | 'file'; agentId?: string; q?: string }

/** Docs + canvases + files merged, newest first. The Bot filter keeps canvases and files only (docs have no Bot). */
export function libraryRows(docs: LibraryDocument[], canvases: Omit<Canvas, 'html'>[], f: LibraryFilter, files: Omit<BotFile, 'text'>[] = []): LibraryRow[] {
  const q = f.q?.trim().toLowerCase()
  const rows: LibraryRow[] = []
  if (f.kind !== 'canvas' && f.kind !== 'file' && !f.agentId) for (const d of docs) rows.push({ type: 'doc', id: d.id, title: d.title, updatedAt: d.updatedAt })
  if (f.kind !== 'doc' && f.kind !== 'file') for (const c of canvases) {
    if (!f.agentId || c.agentId === f.agentId) rows.push({ type: 'canvas', id: c.id, title: c.title, version: c.version, updatedAt: c.updatedAt, agentId: c.agentId })
  }
  if (f.kind !== 'doc' && f.kind !== 'canvas') for (const x of files) {
    if (!f.agentId || x.agentId === f.agentId) rows.push({ type: 'file', id: x.id, title: x.name, version: x.version, kind: x.kind, updatedAt: x.updatedAt, agentId: x.agentId })
  }
  return rows.filter((r) => !q || r.title.toLowerCase().includes(q)).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** How a row opens: in the side panel, or outside the app for Google files. */
export const panelItemOf = (i: LibraryItem): PanelItem | undefined =>
  i.open ? { type: i.open.type, id: i.open.id, title: i.title, version: i.open.version, kind: i.open.fileKind } : undefined
/** Deleting goes to the owning plugin's own route; Google files are not ours to delete. */
export const deletable = (i: LibraryItem): boolean => !!i.open

/** The Canvases section: canvas items only, newest first. */
export const canvasSection = (items: LibraryItem[]): LibraryItem[] =>
  items.filter((i) => i.open?.type === 'canvas').sort((a, b) => b.updatedAt - a.updatedAt)
