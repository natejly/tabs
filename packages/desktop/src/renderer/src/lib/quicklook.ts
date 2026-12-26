import type { LibraryItem } from '@boathouse/protocol'
import { localeTag } from '../../../shared/i18n'
import { dayText } from './timeFormat'

/** Library Quick Look: the pure parts (which tiles it can show, how the arrows move, what to preview). */
export const qlKey = (i: Pick<LibraryItem, 'pluginId' | 'id'>): string => `${i.pluginId}:${i.id}`
/** Only items that open in the viewer have something to look at; Google links and the like keep their own click. */
export const qlItems = (items: readonly LibraryItem[]): LibraryItem[] => items.filter((i) => !!i.open)
/** One arrow press. Ends clamp (the arrow buttons disable there); `wrap` loops, for a held key. */
export const stepIndex = (i: number, d: 1 | -1, n: number, wrap = false): number => (n <= 0 ? -1 : wrap ? (i + d + n) % n : Math.min(n - 1, Math.max(0, i + d)))
/** Where the open file sits in the (possibly reloaded, refiltered) list: its own place, else the neighbour that took it (after a delete), else -1 (nothing left). */
export const resolveIndex = (list: readonly LibraryItem[], key: string, last: number): number => {
  const at = list.findIndex((i) => qlKey(i) === key)
  return at >= 0 ? at : list.length ? Math.min(Math.max(last, 0), list.length - 1) : -1
}
export const counter = (i: number, n: number): string => `${i + 1} of ${n}`

const ext = (t: string) => /\.([a-z0-9]+)$/i.exec(t)?.[1]?.toLowerCase() ?? ''
const TEXT = new Set('txt csv tsv json log yaml yml toml xml ini env py ts tsx js jsx mjs cjs sh bash zsh go rs java kt swift c h cpp rb php sql css'.split(' '))
export type PreviewMode = 'image' | 'audio' | 'video' | 'md' | 'text' | 'thumb' | 'office' | 'legacy' | 'pdf'
/** What the large preview is: the picture itself, a player, readable text, the real viewer (Office, PDF), or the server's thumbnail (canvases, anything else). */
export function previewMode(i: Pick<LibraryItem, 'title' | 'open'>): PreviewMode {
  const e = ext(i.title)
  if (i.open?.type === 'canvas') return 'thumb'
  if (i.open?.type === 'ui') return 'text'
  if (i.open?.type === 'file' && /^(docx|xlsx|pptx)$/.test(e)) return 'office' // the real read-only viewer, in place
  if (i.open?.type === 'file' && /^(doc|xls|ppt|rtf|odt|ods|odp)$/.test(e)) return 'legacy' // LibreOffice PDF when installed
  if (i.open?.type === 'file' && e === 'pdf') return 'pdf'
  if (i.open?.type === 'doc') return 'md'
  if (i.open?.fileKind === 'image' || /^(png|jpe?g|gif|webp|svg|avif|bmp)$/.test(e)) return 'image'
  if (/^(mp3|m4a|wav|aac|flac|ogg|opus|aiff)$/.test(e)) return 'audio'
  if (/^(mp4|mov|m4v|webm)$/.test(e)) return 'video'
  if (e === 'md' || e === 'markdown' || i.open?.fileKind === 'md') return 'md'
  if (TEXT.has(e) || ['txt', 'csv', 'json'].includes(i.open?.fileKind ?? '')) return 'text'
  return 'thumb'
}
const MEDIA: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', aiff: 'audio/aiff', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm' }
export const mediaType = (title: string): string => MEDIA[ext(title)] ?? 'application/octet-stream'
/** The first part of a text file, cut at a line: a preview, not the file. */
export function excerpt(text: string, max = 6000): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false }
  const at = text.lastIndexOf('\n', max)
  return { text: text.slice(0, at > max / 2 ? at : max), cut: true }
}
/** "5m", "2h" for today, else "Nov 10". */
export function when(ms: number, now = Date.now()): string {
  const m = Math.round((now - ms) / 60000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h`
  return dayText(ms, { month: 'short', day: 'numeric' })
}
