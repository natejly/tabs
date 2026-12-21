import { createContext, useContext, useSyncExternalStore } from 'react'

export const REVIEW_KINDS = ['comment', 'quote', 'reply', 'terminal', 'element', 'annotation', 'capture'] as const
export type ReviewKind = (typeof REVIEW_KINDS)[number]
/** A line range, reply or terminal excerpt the owner quoted or commented on, waiting in the session composer. `path` is absent for a quote from a reply and for terminal output. `reply` carries only the response (`msg`) and its opening. */
export interface ReviewItem { id: string; kind: ReviewKind; /** The page a browser chip came from (element, markup, screenshot). */ page?: string; path?: string; start?: number; end?: number; /** Removed lines are numbered in the old file. */ old?: boolean; /** The transcript row (its seq) a quote or reply came from: the chip jumps back to it. */ msg?: string; excerpt: string; comment?: string; /** A side chat's quote: the session it branched from (its record rides the first message) and that session's title. */ from?: string; fromTitle?: string }

export const REVIEW_MAX = 200 // records per message
export const REVIEW_TEXT_MAX = 8000 // excerpt and comment, each
export const REPLY_OPENING = 200 // a reply chip names its response by this much of its start
const KEY = (sid: string) => `tabs.reviews:${sid}`
const MIME = 'application/x-tabs-review'

const store = new Map<string, ReviewItem[]>()
const trash = new Map<string, ReviewItem[][]>() // what was removed, newest last: Undo (Cmd+Z in the empty box) puts it back
const subs = new Set<() => void>()
const NONE: ReviewItem[] = []
const emit = () => subs.forEach((f) => f())
const clamp = (i: Omit<ReviewItem, 'id'>): Omit<ReviewItem, 'id'> => ({ ...i, excerpt: i.excerpt.slice(0, REVIEW_TEXT_MAX), ...(i.comment ? { comment: i.comment.slice(0, REVIEW_TEXT_MAX) } : {}) })
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

/** Waiting comments survive a reload: read once per session, written on every change. */
function load(sid: string): ReviewItem[] {
  let cur = store.get(sid)
  if (cur) return cur
  cur = NONE
  try { const v = JSON.parse(localStorage.getItem(KEY(sid)) ?? '[]'); if (Array.isArray(v)) cur = v.filter((x): x is ReviewItem => !!x && typeof x.id === 'string' && typeof x.excerpt === 'string').slice(0, REVIEW_MAX) } catch { /* no storage: memory only */ }
  if (cur.length) store.set(sid, cur); else cur = NONE // empty is one shared array: a new [] per read loops useSyncExternalStore
  return cur
}
function save(sid: string, next: ReviewItem[]) {
  if (next.length) store.set(sid, next); else store.delete(sid)
  try { if (next.length) localStorage.setItem(KEY(sid), JSON.stringify(next)); else localStorage.removeItem(KEY(sid)) } catch { /* quota or no storage: memory only */ }
  emit()
}

export function addReview(sid: string, item: Omit<ReviewItem, 'id'>): boolean {
  const cur = load(sid)
  if (cur.length >= REVIEW_MAX) return false
  save(sid, [...cur, { ...clamp(item), id: newId() }])
  return true
}
export function removeReview(sid: string, id?: string): void {
  const cur = load(sid)
  const gone = id ? cur.filter((x) => x.id === id) : cur
  if (gone.length) trash.set(sid, [...(trash.get(sid) ?? []).slice(-9), gone])
  save(sid, id ? cur.filter((x) => x.id !== id) : NONE)
}
/** A sent message's chips go for good (no Undo): the words are in the transcript now. */
export function clearSent(sid: string): void { save(sid, NONE) }
/** Puts back the last removed chip(s); false when there is nothing to restore. */
export function undoReview(sid: string): boolean {
  const l = trash.get(sid), last = l?.pop()
  if (!last) return false
  const cur = load(sid)
  save(sid, [...cur, ...last.filter((x) => !cur.some((c) => c.id === x.id))].slice(0, REVIEW_MAX))
  return true
}
/** Sets or clears the owner's note on a chip (a quote becomes a comment on its lines). */
export function noteReview(sid: string, id: string, comment: string): void {
  const c = comment.trim().slice(0, REVIEW_TEXT_MAX)
  save(sid, load(sid).map((x) => (x.id !== id ? x : (({ comment: _c, ...rest }) => ({ ...rest, ...(c ? { comment: c } : {}) }))(x))))
}
/** The session's waiting comments (a stable array until they change). */
export const useReviews = (sid: string): ReviewItem[] => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => load(sid))

/** The waiting chips of the session whose diff or file is on screen, so each line can show a mark beside its number. */
export const MarksContext = createContext<readonly ReviewItem[]>(NONE)
export const useMarks = (): readonly ReviewItem[] => useContext(MarksContext)

/** Does a chip cover this line? `no` is the number shown in the gutter, `removed` a deleted line (numbered in the old file). Used for the marks beside kept comments. */
export function covers(items: readonly ReviewItem[], path: string, no: number, removed: boolean): boolean {
  return items.some((i) => i.path === path && i.start !== undefined && !!i.old === removed && no >= i.start && no <= (i.end ?? i.start))
}

/** A chip as clipboard data: plain text for any field, and the record itself so a paste into a composer brings the chip back. */
export function copyReview(e: { clipboardData: DataTransfer | null }, i: ReviewItem): void {
  e.clipboardData?.setData('text/plain', withReviews('', [i]))
  e.clipboardData?.setData(MIME, JSON.stringify(i))
}
/** The chip a paste carries, or null for ordinary text. */
export function pastedReview(e: { clipboardData: DataTransfer | null }): Omit<ReviewItem, 'id'> | null {
  try {
    const v = JSON.parse(e.clipboardData?.getData(MIME) || 'null') as ReviewItem | null
    if (!v || typeof v.excerpt !== 'string' || !(REVIEW_KINDS as readonly string[]).includes(v.kind)) return null
    const { id: _id, ...rest } = v
    return rest
  } catch { return null }
}

const BROWSER_NAME = { element: 'page element', annotation: 'page markup', capture: 'page screenshot' } as const
const hostOf = (u: string): string => { try { return new URL(u).host || u } catch { return u } }
/** "src/a.ts:12-15", "src/a.ts:12", "src/a.ts:12-15 (before the change)". */
export function refOf(i: ReviewItem): string {
  if (i.kind === 'terminal') return 'the terminal'
  if (i.kind === 'element' || i.kind === 'annotation' || i.kind === 'capture') return `${BROWSER_NAME[i.kind]}${i.page ? ` on ${hostOf(i.page)}` : ''}`
  if (!i.path) return i.kind === 'reply' ? 'your earlier response' : 'a reply'
  const r = i.start === undefined ? '' : i.end !== undefined && i.end !== i.start ? `:${i.start}-${i.end}` : `:${i.start}`
  return `${i.path}${r}${i.old ? ' (before the change)' : ''}`
}

/** The message the agent reads: each comment with its file:line and the lines, then the owner's own words. */
export function withReviews(text: string, items: ReviewItem[]): string {
  if (!items.length) return text
  const body = items.map((i) => {
    if (i.kind === 'reply') return `Replying to your earlier response, which began:\n> ${i.excerpt.replace(/\s+/g, ' ').slice(0, REPLY_OPENING)}${i.comment ? `\n${i.comment}` : ''}`
    const side = i.from ? `Side chat: this branches off the session "${i.fromTitle ?? i.from}" (its record is attached). Answer from it and do not change files unless asked.\n` : ''
    const fence = '`'.repeat(Math.max(3, ...[...i.excerpt.matchAll(/`+/g)].map((m) => m[0].length + 1)))
    return `${side}${i.kind === 'comment' ? 'Comment' : i.kind === 'terminal' ? 'Terminal output' : i.kind === 'quote' ? 'Quote' : BROWSER_NAME[i.kind as keyof typeof BROWSER_NAME].replace(/^./, (c) => c.toUpperCase())}${i.kind === 'terminal' ? '' : ` on ${i.page ?? refOf(i)}`}:\n${fence}\n${i.excerpt}\n${fence}${i.comment ? `\n${i.comment}` : ''}`
  }).join('\n\n')
  return text ? `${body}\n\n${text}` : body
}

/** The 1-based line a character offset falls on. */
export const lineAt = (text: string, offset: number): number => { let n = 1; for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) n++; return n }

/** The terminal's "Add to chat": selected output becomes a chip of this session. */
export const quoteTerm = (sid: string) => (text: string): void => { addReview(sid, { kind: 'terminal', excerpt: text.replace(/\s+$/, '') }) }


/** What a browser tab hands to a coding session's composer: the element the owner pointed at, their markup, or a screenshot (the image itself attaches as a file). Page text is untrusted data and says so (pickedText, annotationText). */
export function addPageChip(sid: string, kind: 'element' | 'annotation' | 'capture', page: string, excerpt: string): boolean {
  return addReview(sid, { kind, page: page.slice(0, 500), excerpt })
}
export { load as loadReviews } // the snapshot useReviews reads; exported for the stable-reference test
