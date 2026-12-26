import type { Agent, Presentation } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import type { ToolDef } from './tools/types.js'

export type { Presentation }

const SECRET_KEY = /token|password|passwd|secret|api_?key|authorization|credential/i
const BIDI = /[​-‏‪-‮⁦-⁩﻿]/g
const CTRL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/** Plain text only: control, bidi and zero-width chars removed, capped with an ellipsis. `keepNewlines` for command fields. */
export function sanitizeText(s: unknown, max: number, keepNewlines = false): string {
  let t = String(s ?? '').replace(BIDI, '')
  t = keepNewlines ? t.replace(/\t/g, ' ').replace(CTRL, ' ') : t.replace(/[\n\r\t]/g, ' ').replace(CTRL, ' ')
  return t.length > max ? t.slice(0, Math.max(0, max - 1)) + '…' : t
}

/** Fields that keep their full text (up to 2000): code-like bodies, and a scope statement the owner must read whole before approving. */
const NEWLINE_LABELS = /^(command|script|code|body|text|content|change|if approved)$/i
const clean = (s: string | undefined, max: number, nl = false) => (s === undefined ? undefined : sanitizeText(s, max, nl))
const safeHref = (h: string | undefined) => (h && /^https?:\/\//i.test(h.trim()) ? sanitizeText(h.trim(), 500) : undefined)

/** Applies sanitizeText to every string, caps items at 20 and fields at 12, drops non-http(s) hrefs. */
export function sanitizePresentation(p: Presentation): Presentation {
  const out: Presentation = { title: sanitizeText(p.title, 120) }
  if (p.summary) out.summary = sanitizeText(p.summary, 300)
  if (p.warning) out.warning = sanitizeText(p.warning, 300)
  if (p.items) {
    out.items = p.items.slice(0, 20).map((i) => {
      const r: NonNullable<Presentation['items']>[number] = { icon: sanitizeText(i.icon, 20), primary: sanitizeText(i.primary, 200) }
      const sec = clean(i.secondary, 200), meta = clean(i.meta, 100), href = safeHref(i.href)
      if (sec) r.secondary = sec
      if (meta) r.meta = meta
      if (href) r.href = href
      if (i.bot) r.bot = sanitizeText(i.bot, 80)
      return r
    })
  }
  if (p.fields) {
    out.fields = p.fields.slice(0, 12).map((f) => ({ label: sanitizeText(f.label, 60), value: sanitizeText(f.value, NEWLINE_LABELS.test(f.label) ? 2000 : 200, true) }))
    // A cut command hides its tail from the owner; say so (the full text still runs).
    const cut = p.fields.find((f) => NEWLINE_LABELS.test(f.label) && f.value.length > 2000)
    if (cut) out.warning = sanitizeText([out.warning, `Showing first 2000 of ${cut.value.length} chars`].filter(Boolean).join(' '), 300)
  }
  return out
}

/** eventId -> "Event", messageIds -> "Messages", send_to -> "Send to". */
export function humanizeKey(k: string): string {
  const s = k
    .replace(/(?<=[a-z])Ids?$|_ids?$/, (m) => (/s$/.test(m) ? 's' : ''))
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase()
  const h = s || k.toLowerCase()
  return h.charAt(0).toUpperCase() + h.slice(1)
}

function scalar(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'string') return sanitizeText(v, 200)
  if (v !== null && typeof v === 'object') return sanitizeText(JSON.stringify(v), 200)
  return sanitizeText(v, 200)
}

const DIFF_SIDE = 950
/** An edit's "old" and "new" as one diff. Each side is cut on its own, so a long old text never pushes the new one off the card. */
function diffOf(old: string, next: string): { value: string; cut: boolean } {
  let cut = false
  const side = (s: string, sign: string) => {
    const lines = s.slice(0, DIFF_SIDE).split('\n').map((l) => `${sign} ${l}`)
    if (s.length > DIFF_SIDE) { cut = true; lines.push(`${sign} … (${s.length - DIFF_SIDE} more characters)`) }
    return lines.join('\n')
  }
  return { value: [old && side(old, '-'), next && side(next, '+')].filter(Boolean).join('\n'), cut }
}

/** Generic card from raw input: labelled fields; arrays also listed as items. Never shows secret-looking keys' values. */
export function fallbackPresentation(toolName: string, input: Record<string, unknown>, title = toolName): Presentation {
  const fields: { label: string; value: string }[] = []
  const items: NonNullable<Presentation['items']> = []
  const [old, next] = typeof input?.old === 'string' ? [input.old, input.new] : [input?.old_string, input?.new_string]
  const diff = typeof old === 'string' && typeof next === 'string' ? diffOf(old, next) : undefined
  for (const [k, v] of Object.entries(input ?? {})) {
    if (v === null || v === undefined) continue
    if (diff && /^(old|new|old_string|new_string)$/.test(k)) continue
    const label = humanizeKey(k)
    if (SECRET_KEY.test(k)) fields.push({ label, value: '(hidden)' })
    else if (Array.isArray(v)) {
      fields.push({ label, value: `${v.length} item${v.length === 1 ? '' : 's'}` })
      for (const x of v.slice(0, 20)) items.push({ icon: 'plug', primary: scalar(x), secondary: label })
    } else if (typeof v === 'object') fields.push({ label, value: `${Object.keys(v).length} fields` })
    else fields.push({ label, value: typeof v === 'string' ? sanitizeText(v, NEWLINE_LABELS.test(label) ? 2000 : 200, true) : scalar(v) })
  }
  if (diff) fields.push({ label: 'Change', value: sanitizeText(diff.value, 2000, true) })
  return { title, ...(diff?.cut ? { warning: 'The change is too long to show whole. Deny it unless you know what it does.' } : {}), ...(fields.length ? { fields } : {}), ...(items.length ? { items } : {}) }
}

/** For plugin lookups: rejects if `p` takes longer than `ms`. */
export function lookupTimeout<T>(p: Promise<T>, ms = 2500): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('lookup timed out')), ms) })]).finally(() => clearTimeout(timer))
}

export const TAINT_WARNING = 'This was suggested after reading an untrusted page'

/** Never throws. Plugin `present` (timed out, guarded) or the generic fallback, always sanitized. */
export async function buildPresentation(
  ctx: Ctx,
  def: ToolDef,
  input: Record<string, unknown>,
  o: { agent: Agent; tainted: boolean; outbound: boolean; timeoutMs?: number; title?: string; taskGrantable?: boolean },
): Promise<Presentation> {
  let p: Presentation
  try {
    if (!def.present) throw new Error('none')
    p = await lookupTimeout(def.present(ctx, input, { agent: o.agent, taskGrantable: o.taskGrantable }), o.timeoutMs ?? 3000)
  } catch {
    p = fallbackPresentation(def.name, input, o.title ?? safeSummary(def, input))
    if (def.present) p.summary = 'Details could not be looked up; showing the raw request.'
  }
  const s = sanitizePresentation(p)
  if (!s.title.endsWith('?')) s.title = `${s.title.replace(/[.:!\s]+$/, '')}?` // every card title is a question
  if (o.tainted && o.outbound) s.warning = s.warning ? `${s.warning} ${TAINT_WARNING}` : TAINT_WARNING
  return s
}

function safeSummary(def: ToolDef, input: Record<string, unknown>): string {
  try { return def.summary(input) || def.name } catch { return def.name }
}

/** Plain-text rendering for Telegram, notifications and audit. */
export function presentationText(p: Presentation): string {
  const lines = [p.title]
  if (p.summary) lines.push(p.summary)
  for (const i of p.items ?? []) lines.push(`- ${i.primary}${i.secondary ? ` — ${i.secondary}` : ''}${i.meta ? ` · ${i.meta}` : ''}`)
  for (const f of p.fields ?? []) lines.push(`${f.label}: ${f.value}`)
  if (p.warning) lines.push(`Warning: ${p.warning}`)
  return lines.join('\n')
}
