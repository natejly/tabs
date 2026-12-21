import { useSyncExternalStore } from 'react'

import type { WebPageRef } from '@boathouse/protocol'
import { pageTextFile } from '../../../shared/pageText'
import { fenceName, pickedText, type PickedElement } from '../../../shared/pickElement'
import { annotationText, type Annotation } from '../../../shared/annotate'
import { localeTag } from '../../../shared/i18n'

/**
 * "About this page": what a Browser tab hands a Bot's chat. The address, title and any selected text go as quoted data. The page's own text goes only when
 * the owner leaves "Include page text" on, and then as an attachment marked as untrusted web content (never in the message; nor is the address, title or selection: they ride on the attachment): the Bot reads it with
 * attachment_read, which taints its turn like reading any page. One per Bot, shown as a chip in that Bot's composer until sent or dismissed.
 */
export interface PageContext {
  title: string; url: string; selection?: string
  /** Readable text of the page, already capped (main/web.ts). Absent when the page was not showing or the owner has not asked for it. */
  text?: string
  /** The owner's "Include page text" switch (default on). Only matters when `text` exists. */
  include?: boolean
  /** The text was cut at the cap. */
  truncated?: boolean
  /** Why there is no text, shown on the chip. */
  note?: string
  /** The element the owner pointed at (bounded in main). Its tag, role, name and selector ride in the fence; its text and HTML preview go in the attachment. */
  element?: PickedElement
  /** The rest of the owner's markup (more elements, regions, freehand marks, a note). */
  annotation?: Annotation
}
/**
 * What goes up with the message: a `web` attachment (never prose in the message). Its file holds the page text when the chip carries it and it is switched on, else only the
 * address; `web` is what the chip, the transcript and the model's data block are built from. Null when there is no address to attach.
 */
export function pageUpload(c: PageContext): { file: { name: string; body: string }; web: WebPageRef } | null {
  if (!c.url.trim()) return null
  const e = c.element, pageText = c.text && c.include !== false ? c.text : ''
  const mark = [e ? pickedText(e) : '', c.annotation ? annotationText(c.annotation) : ''].filter(Boolean).join('\n\n')
  const text = mark ? `${mark}${pageText ? `\n\nPage text:\n${pageText}` : ''}` : pageText
  return { file: pageTextFile(c.title, c.url, text), web: { title: oneLine(c.title, 200) || 'Untitled', url: oneLine(c.url, 500), ...(c.selection?.trim() ? { selection: c.selection.trim().slice(0, 2000) } : {}), ...(text ? { chars: text.length } : {}), ...(e ? { element: { tag: e.tag, ...(e.role ? { role: e.role } : {}), ...(e.name ? { name: fenceName(e.name) } : {}), selector: e.selector } } : {}) } }
}
const ctxs = new Map<string, PageContext>()
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
export const setPageContext = (botId: string, c: PageContext | null): void => { if (c) ctxs.set(botId, c); else ctxs.delete(botId); emit() }
export const pageContextOf = (botId: string): PageContext | undefined => ctxs.get(botId)
export const usePageContext = (botId: string): PageContext | undefined => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => ctxs.get(botId))

const oneLine = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n)
/** The chip's size note: "12,340 characters" (cut at the cap). */
export const pageCharsText = (c: PageContext): string => (c.text ? `${c.text.length.toLocaleString(localeTag())} characters${c.truncated ? ' (cut)' : ''}` : '')
/** Where a page chip leads: the address's host, without "www.". */
export const hostOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }
