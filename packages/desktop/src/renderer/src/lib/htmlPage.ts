import { addressOfSource, isHtmlFileName, type HtmlSource } from '../../../shared/htmlPage'
import { setWebUrl } from './webTab'
import type { OpenItem } from './stage'
import type { PanelItem } from './panel'

/**
 * HTML files as pages: a `web` tab whose ref starts `file:` is in file mode (WebTab). Its source (a folder path or a Library file) is kept here so it opens again after a restart:
 * the page address itself (`tabspage://<token>/...`) is made fresh by main each time and is never stored.
 */
const KEY = 'boathouse.web.files'
const read = (): Record<string, HtmlSource> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {} } catch { return {} } }
const write = (m: Record<string, HtmlSource>): void => { try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* private mode */ } }
export const isFileRef = (ref: string): boolean => ref.startsWith('file:')
export const fileSourceOf = (ref: string): HtmlSource | null => (isFileRef(ref) ? (read()[ref] ?? null) : null)
export function setFileSource(ref: string, src: HtmlSource): void {
  const m = read()
  m[ref] = src
  const keys = Object.keys(m)
  for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete m[k]
  write(m)
}
export function forgetFileSource(ref: string): void { const m = read(); if (ref in m) { delete m[ref]; write(m) } }
const baseName = (s: string): string => s.split('/').pop() || s
export const fileRefOf = (src: HtmlSource): string => (src.kind === 'path' ? `file:p:${src.path}` : `file:${src.kind === 'library' ? 'l' : 'a'}:${src.id}`)
export const fileTitle = (src: HtmlSource): string => baseName(src.kind === 'path' ? src.path : src.name)
/** The tab for an HTML file shown as a page. The same file is one tab (the ref is its source), so opening it again focuses it. */
export function newFileTab(botId: string, src: HtmlSource): OpenItem {
  const ref = fileRefOf(src)
  setFileSource(ref, src)
  setWebUrl(ref, addressOfSource(src)) // what the page chips, the strip and the Open box show for it
  return { kind: 'web', ref, botId, title: fileTitle(src) }
}
/** An HTML file opened from the Library (or the "Preview" of one) or as a chat attachment is a page; everything else keeps its viewer. */
export const htmlPageItem = (item: PanelItem, botId: string): OpenItem | null =>
  (item.type === 'file' || (item.type === 'preview' && item.kind === 'file')) && isHtmlFileName(item.title) ? newFileTab(botId, { kind: 'library', id: item.id, name: item.title })
  : item.type === 'attachment' && isHtmlFileName(item.title) ? newFileTab(botId, { kind: 'attachment', id: item.id, name: item.title })
  : null
