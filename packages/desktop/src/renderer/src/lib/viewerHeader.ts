import type { IconName } from '../components/icons'

/** What a viewer is showing, for the shell header. `file` is a Bot file with no preview. */
export type ViewerKind = 'md' | 'code' | 'html' | 'canvas' | 'doc' | 'ui' | 'pdf' | 'image' | 'sheet' | 'slides' | 'docx' | 'file'

/** Which parts of the one header a kind gets. Everything else (expand, pop out, close, share) is the same for every kind. */
export interface HeaderPlan {
  glyph: IconName
  /** View | Edit segmented toggle. */
  toggle: boolean
  /** The slot holds autosave state while editing. */
  autosave: boolean
  /** The slot holds a page pager. */
  pager: boolean
}

const GLYPH: Record<ViewerKind, IconName> = { md: 'file', doc: 'file', docx: 'file', pdf: 'file', file: 'file', code: 'code', html: 'globe', canvas: 'canvas', ui: 'panel', image: 'image', sheet: 'sheet', slides: 'slides' }
// A canvas is always editable through its own surface (no toggle); html files toggle between the page and its source.
const TOGGLE: ReadonlySet<ViewerKind> = new Set(['md', 'code', 'html'])

export function headerPlan(kind: ViewerKind, editing: boolean): HeaderPlan {
  return { glyph: GLYPH[kind], toggle: TOGGLE.has(kind), autosave: editing && (kind === 'md' || kind === 'code'), pager: kind === 'pdf' }
}

/** The version chip only appears when there is history to look at. */
export const showVersionChip = (version: number | undefined): version is number => typeof version === 'number' && version > 1

/** Which viewer kind a Bot file is: markdown notes, html, other text (code), or a binary kind's own viewer. */
export function fileViewerKind(f: { kind?: string; name: string }, viewer: 'pdf' | 'sheet' | 'slides' | 'docx' | 'image' | 'text', md: boolean, html: boolean): ViewerKind {
  if (md) return 'md'
  if (html) return 'html'
  if (f.kind === 'other') return 'file'
  return viewer === 'text' ? 'code' : viewer
}

/** The file's change stamp. A rewrite keeps the blob address, so the PDF and image viewers key their load on this to fetch the new bytes. */
export const fileStamp = (f?: { version?: number; updatedAt?: number } | null): string => `${f?.version ?? 0}:${f?.updatedAt ?? ''}`
