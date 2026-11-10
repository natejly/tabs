import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Ctx } from '../../ctx.js'
import { pageRange } from '../../tools/range.js'
import { extract, ExtractError } from '../../uploads/extract.js'
import { MB } from '../../uploads/limits.js'
import { uid } from '../../util.js'
import { verifyCaptureToken } from '../capture/index.js'
import { allowedOrigins } from './pair.js'

/** The extension refuses bigger files too (control.js PDF_MAX); the route enforces it again. */
export const PDF_MAX = 20 * MB
/** Text per call: under guard()'s 30,000-character cap so a page is never cut by it. */
export const PDF_CHARS = 28_000
/** Below this many characters per page the pages are images (a page number or two is not a text layer). */
const NEAR_EMPTY = 10
export const SCANNED = 'This PDF has no text layer (scanned). Use screenshot to view pages.'

// ponytail: in memory, one slot per outstanding chrome call; a restart drops them (the call then fails and the model retries).
const slots = new Map<string, { bytes?: Buffer }>()
/** The model asked for a PDF's text: the extension may upload one file for this nonce, once. `take` hands it over; `drop` closes the slot. */
export function expectPdf(): { nonce: string; take(): Buffer | undefined; drop(): void } {
  const nonce = uid()
  slots.set(nonce, {})
  return { nonce, take: () => slots.get(nonce)?.bytes, drop: () => void slots.delete(nonce) }
}

export const isPdfBytes = (b: Buffer): boolean => b.subarray(0, 1024).indexOf('%PDF-') >= 0

/** `POST /api/chromectl/pdf/:nonce`: the extension's upload of the open tab's PDF. The capture token (the one hello uses) is the credential, as on the socket; no open slot, no upload. */
export function pdfRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/chromectl/pdf/:nonce', bodyLimit({ maxSize: PDF_MAX, onError: (c) => c.json({ error: 'That PDF is too large' }, 413) }), async (c: Context) => {
    const origin = c.req.header('origin')
    if (origin && !allowedOrigins().has(origin)) return c.json({ error: 'Forbidden' }, 403) // browsers always send one: only our extension's
    const given = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1]
    if (!verifyCaptureToken(ctx, given)) return c.json({ error: 'Unauthorized' }, 401)
    const slot = slots.get(c.req.param('nonce') ?? '')
    if (!slot || slot.bytes) return c.json({ error: 'Nobody asked for that PDF' }, 404)
    const bytes = Buffer.from(await c.req.arrayBuffer())
    if (!isPdfBytes(bytes)) return c.json({ error: 'Not a PDF' }, 415)
    slot.bytes = bytes
    return c.json({ ok: true })
  })
}

/** The text of one window of pages, marked and paged like host_read_pdf: whole pages up to PDF_CHARS, a "showing pages A-B of N" line and how to ask for the rest. */
export async function pdfText(bytes: Buffer, pages: unknown, signal?: AbortSignal): Promise<string> {
  const [from, to] = typeof pages === 'string' && pages.trim() ? pageRange(pages) : [1, Infinity]
  let x
  try { x = await extract('pdf', bytes, undefined, { from, to, budget: PDF_CHARS, signal }) } catch (e) {
    if (e instanceof ExtractError && e.code === 'password') throw new Error('This PDF is password-protected. Call handoff so the owner can open it, or ask them for the text.')
    throw e instanceof ExtractError ? new Error(`${e.message}. Use screenshot to view the PDF instead.`) : e
  }
  const total = x.pages ?? 0
  if (x.warnings.includes('no text layer')) return SCANNED
  if (from > total) throw new Error(`This PDF has ${total} page${total === 1 ? '' : 's'}`)
  const texts = x.pageTexts ?? []
  const body: string[] = []
  let chars = 0
  for (const [k, t] of texts.entries()) {
    if (body.length && chars + t.length > PDF_CHARS) break
    body.push(`--- page ${from + k} ---\n\n${t.trimEnd().slice(0, PDF_CHARS)}`)
    chars += t.length
  }
  const last = from + body.length - 1
  if (texts.slice(0, body.length).join('').trim().length < NEAR_EMPTY * body.length) return `Pages ${from}-${last} of ${total} have no text layer (scanned). Use screenshot to view pages.`
  const end = Math.min(to, total)
  const more = last < end ? ` (output limit; call get_text with pages "${last + 1}-${end}" for the rest)` : ''
  return `PDF, showing pages ${from}-${last} of ${total}${more}\n\n${body.join('\n\n')}`
}
