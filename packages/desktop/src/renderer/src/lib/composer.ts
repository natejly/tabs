/** Pure logic for the shared email composer (kept free of React so it is tested in node). */

export const MAX_RECIPIENTS = 20
export type Field = 'to' | 'cc' | 'bcc'

export interface ComposerState {
  /** From: the account's email (empty = the default account). */
  account: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
}

// ---- recipients ----
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/
export const isValidEmail = (s: string): boolean => EMAIL.test(s)

/** One token to its plain address: `Name <a@b.co>` and `<a@b.co>` give `a@b.co`; anything else is kept as typed (trimmed, quotes and trailing punctuation dropped). */
export function plainAddress(token: string): string {
  const t = token.trim()
  const m = /<([^<>]*)>\s*$/.exec(t)
  return (m ? m[1]! : t).trim().replace(/^["']+|["']+$/g, '').trim()
}

/** Split typed or pasted text into addresses on commas, semicolons, whitespace and newlines; `Name <a@b.co>` forms are kept whole and reduced to the address. */
export function splitRecipients(text: string): string[] {
  const out: string[] = []
  // pull "Name <addr>" groups out first so the spaces inside the name do not split them
  const rest = text.replace(/[^,;\n<>]*<[^<>]*>/g, (m) => { out.push(plainAddress(m)); return ',' })
  for (const p of rest.split(/[\s,;]+/)) if (p.trim()) out.push(plainAddress(p))
  // keep the textual order of mixed input: groups first is fine for chips, but preserve order when no groups
  return out.filter(Boolean)
}

export interface AddResult { chips: string[]; added: number; dupes: number; overflow: number }
/** Add the addresses found in `text` to a field: case-insensitive dedupe (first spelling wins), at most `max` chips. */
export function addRecipients(chips: string[], text: string, max = MAX_RECIPIENTS): AddResult {
  const seen = new Set(chips.map((c) => c.toLowerCase()))
  const next = [...chips]
  let dupes = 0, overflow = 0, added = 0
  for (const a of splitRecipients(text)) {
    if (seen.has(a.toLowerCase())) { dupes++; continue }
    if (next.length >= max) { overflow++; continue }
    seen.add(a.toLowerCase()); next.push(a); added++
  }
  return { chips: next, added, dupes, overflow }
}

/** Keys that turn the typed text into a chip. */
export const COMMIT_KEYS = new Set(['Enter', ',', ';', ' ', 'Tab'])
/** Tab only commits when there is text (otherwise it moves focus). Enter/comma/semicolon/space always commit non-empty text. */
export const shouldCommit = (key: string, pending: string): boolean => pending.trim() !== '' && COMMIT_KEYS.has(key)
/** Backspace in an empty input removes the last chip. */
export const removesLast = (key: string, pending: string, count: number): boolean => key === 'Backspace' && pending === '' && count > 0

/** A message for the Send button's hint, or null when the recipients are fine. */
export function recipientError(s: Pick<ComposerState, 'to' | 'cc' | 'bcc'>): string | null {
  if (!s.to.length) return 'Add at least one recipient'
  const bad = [...s.to, ...s.cc, ...s.bcc].filter((a) => !isValidEmail(a))
  if (bad.length) return `Fix or remove ${bad.length === 1 ? 'this address' : 'these addresses'}: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ', ...' : ''}`
  return null
}

// ---- suggestions (recent correspondents harvested from data already in memory) ----
/** Addresses (deduped, most recent first) from any objects shaped like { from: {email}, to: string[], cc: string[] }. */
export function harvestContacts(items: unknown[], exclude: string[] = []): string[] {
  const skip = new Set(exclude.map((e) => e.toLowerCase()))
  const out = new Map<string, string>()
  const add = (v: unknown) => { if (typeof v === 'string' && isValidEmail(v) && !skip.has(v.toLowerCase()) && !out.has(v.toLowerCase())) out.set(v.toLowerCase(), v) }
  for (const it of items) {
    const o = it as { from?: { email?: unknown }; to?: unknown; cc?: unknown } | null
    if (!o || typeof o !== 'object') continue
    add(o.from?.email)
    for (const k of [o.to, o.cc]) if (Array.isArray(k)) k.forEach(add)
  }
  return [...out.values()]
}
export const suggest = (pool: string[], typed: string, taken: string[], limit = 6): string[] => {
  const q = typed.trim().toLowerCase()
  if (!q) return []
  const t = new Set(taken.map((x) => x.toLowerCase()))
  return pool.filter((a) => !t.has(a.toLowerCase()) && a.toLowerCase().includes(q)).slice(0, limit)
}

// ---- markdown-light toolbar ----
export interface Edit { value: string; start: number; end: number }
export type Format = 'bold' | 'italic' | 'link' | 'list'

const wrap = (v: string, s: number, e: number, mark: string): Edit => {
  const sel = v.slice(s, e)
  // already wrapped: unwrap
  if (sel.length >= mark.length * 2 && sel.startsWith(mark) && sel.endsWith(mark)) {
    const inner = sel.slice(mark.length, -mark.length)
    return { value: v.slice(0, s) + inner + v.slice(e), start: s, end: s + inner.length }
  }
  if (!sel) return { value: v.slice(0, s) + mark + mark + v.slice(e), start: s + mark.length, end: s + mark.length }
  return { value: v.slice(0, s) + mark + sel + mark + v.slice(e), start: s + mark.length, end: e + mark.length }
}

/** Insert markdown-light syntax around the selection (or at the caret). Pure: returns the new text and selection. */
export function applyFormat(value: string, start: number, end: number, kind: Format): Edit {
  const s = Math.max(0, Math.min(start, end)), e = Math.min(value.length, Math.max(start, end))
  if (kind === 'bold') return wrap(value, s, e, '**')
  if (kind === 'italic') return wrap(value, s, e, '*')
  if (kind === 'link') {
    const sel = value.slice(s, e)
    const text = sel || 'link text'
    const url = 'https://'
    const out = `[${text}](${url})`
    const urlStart = s + text.length + 3
    return { value: value.slice(0, s) + out + value.slice(e), start: urlStart, end: urlStart + url.length }
  }
  // list: prefix every line touched by the selection with "- " (or remove it when all already have it)
  const from = value.lastIndexOf('\n', s - 1) + 1
  let to = value.indexOf('\n', e)
  if (to < 0) to = value.length
  const lines = value.slice(from, to).split('\n')
  const all = lines.every((l) => l.startsWith('- '))
  const next = lines.map((l) => (all ? l.slice(2) : l.startsWith('- ') ? l : `- ${l}`))
  const joined = next.join('\n')
  return { value: value.slice(0, from) + joined + value.slice(to), start: from, end: from + joined.length }
}

/** Keyboard shortcut to format, or undefined. */
export const shortcutFormat = (key: string): Format | undefined => ({ b: 'bold', i: 'italic', k: 'link' } as const)[key.toLowerCase() as 'b' | 'i' | 'k']

const csv = (a: string[]): string => a.join(", ")
// ---- state <-> approval review / draft card ----
/** The composer's starting state from a `google.compose` approval review (server-built; From is the account's email). */
export function fromReview(d: Record<string, any> | undefined): ComposerState {
  const s = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  return { account: typeof d?.from?.email === 'string' ? d.from.email : '', to: s(d?.to), cc: s(d?.cc), bcc: s(d?.bcc), subject: String(d?.subject ?? ''), body: String(d?.body ?? '') }
}

export const sameState = (a: ComposerState, b: ComposerState): boolean =>
  a.account === b.account && a.subject === b.subject && a.body === b.body && (['to', 'cc', 'bcc'] as const).every((k) => a[k].length === b[k].length && a[k].every((x, i) => x === b[k][i]))

/** The fields the owner changed since `initial`: what the approval card sends with Approve ({} = approve as proposed). */
export function composeEdits(initial: ComposerState, now: ComposerState): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of ['to', 'cc', 'bcc'] as const) if (now[k].join(', ') !== initial[k].join(', ')) out[k] = now[k].join(', ')
  for (const k of ['subject', 'body', 'account'] as const) if (now[k] !== initial[k]) out[k] = now[k]
  return out
}

/** The draft widget's card data to composer state. */
export function fromDraft(d: Record<string, any> | undefined): ComposerState {
  const s = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  return { account: typeof d?.account?.email === 'string' ? d.account.email : '', to: s(d?.to), cc: s(d?.cc), bcc: s(d?.bcc), subject: String(d?.subject ?? ''), body: String(d?.body ?? '') }
}

/** The `save` action input. The account is only sent when From changed (a change moves the draft to the other mailbox). */
export function toSaveInput(s: ComposerState, saved: ComposerState): Record<string, unknown> {
  return { to: csv(s.to), cc: csv(s.cc), bcc: csv(s.bcc), subject: s.subject, body: s.body, ...(s.account && s.account !== saved.account ? { account: s.account } : {}) }
}

// ---- held send card ----
export interface HeldView { sendNow: boolean; undo: boolean; edit: boolean; countdown: boolean; sentLink: boolean; pulledBack: boolean; failed: boolean; stale: boolean }
/** Which controls the outgoing-mail card shows for an entry. `now` decides whether the hold is already over (sending). */
export function heldView(o: { status: string; dueAt: number; url?: string }, now: number): HeldView {
  const held = o.status === 'held'
  const running = held && o.dueAt - now > 0
  return { sendNow: running, undo: running, edit: running, countdown: running, sentLink: o.status === 'sent' && !!o.url, pulledBack: o.status === 'cancelled', failed: o.status === 'failed', stale: o.status === 'stale' }
}

export interface SentView { label: string; tone: 'ok' | 'warning' | 'plain'; diffs: string[] }
/** The status line for a sent email: Gmail's Sent copy is read back by the server (`verify`); old rows have none. */
export function sentView(verify?: { state: string; diffs?: string[] }): SentView {
  if (verify?.state === 'ok') return { label: 'Sent ✓', tone: 'ok', diffs: [] }
  if (verify?.state === 'differs') return { label: 'Sent, but Gmail shows a difference', tone: 'warning', diffs: (verify.diffs ?? []).filter((d) => typeof d === 'string') }
  if (verify?.state === 'unread') return { label: 'Sent (could not be verified)', tone: 'plain', diffs: [] }
  return { label: 'Sent', tone: 'plain', diffs: [] }
}

// ---- markdown-light preview (our own subset: **bold**, *italic*, [text](url), "- " lists; never HTML) ----
export type Inline = { t: 'text'; v: string } | { t: 'b'; c: Inline[] } | { t: 'i'; c: Inline[] } | { t: 'a'; href: string; v: string }
export type Block = { t: 'p'; c: Inline[] } | { t: 'ul'; items: Inline[][] }
/** Only http(s) destinations count as links; javascript:, data: and the rest stay plain text. */
export const isSafeLink = (u: string): boolean => { try { return /^https?:$/.test(new URL(u).protocol) } catch { return false } }
const INLINE = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]*)\]\(([^)\s]*)\)/g
export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of s.matchAll(INLINE)) {
    if (m.index! > last) out.push({ t: 'text', v: s.slice(last, m.index) })
    if (m[1] !== undefined) out.push({ t: 'b', c: parseInline(m[1]) })
    else if (m[2] !== undefined) out.push({ t: 'i', c: parseInline(m[2]) })
    else out.push(isSafeLink(m[4]!) ? { t: 'a', href: m[4]!, v: m[3] || m[4]! } : { t: 'text', v: m[0] })
    last = m.index! + m[0].length
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) })
  return out
}
export function parseBody(src: string): Block[] {
  const out: Block[] = []
  let para: string[] = []
  const flush = () => { if (para.length) out.push({ t: 'p', c: parseInline(para.join('\n')) }); para = [] }
  for (const line of src.split('\n')) {
    if (line.startsWith('- ')) {
      flush()
      const last = out[out.length - 1]
      if (last?.t === 'ul') last.items.push(parseInline(line.slice(2))); else out.push({ t: 'ul', items: [parseInline(line.slice(2))] })
    } else if (!line.trim()) flush()
    else para.push(line)
  }
  flush()
  return out
}

// ---- misc ----
export const formatSize = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** The connected account a From value (email, label or id) names, case-insensitively. */
export function matchAccount<T extends { id: string; email: string; label?: string }>(accounts: T[], ref: string): T | undefined {
  const r = ref.trim().toLowerCase()
  return r ? accounts.find((a) => a.email.toLowerCase() === r || a.id.toLowerCase() === r || (a.label ?? '').toLowerCase() === r) : undefined
}
