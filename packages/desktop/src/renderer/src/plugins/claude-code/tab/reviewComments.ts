import { useSyncExternalStore } from 'react'

/** A line range the owner quoted or commented on, waiting in the session composer. `path` is absent for a quote from a reply. */
export interface ReviewItem { id: string; kind: 'comment' | 'quote'; path?: string; start?: number; end?: number; /** Removed lines are numbered in the old file. */ old?: boolean; excerpt: string; comment?: string }

export const REVIEW_MAX = 200 // records per message
export const REVIEW_TEXT_MAX = 8000 // excerpt and comment, each

const store = new Map<string, ReviewItem[]>()
const subs = new Set<() => void>()
const NONE: ReviewItem[] = []
const emit = () => subs.forEach((f) => f())

export function addReview(sid: string, item: Omit<ReviewItem, 'id'>): boolean {
  const cur = store.get(sid) ?? NONE
  if (cur.length >= REVIEW_MAX) return false
  store.set(sid, [...cur, { ...item, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, excerpt: item.excerpt.slice(0, REVIEW_TEXT_MAX), ...(item.comment ? { comment: item.comment.slice(0, REVIEW_TEXT_MAX) } : {}) }])
  emit()
  return true
}
export function removeReview(sid: string, id?: string): void {
  const next = id ? (store.get(sid) ?? NONE).filter((x) => x.id !== id) : NONE
  if (next.length) store.set(sid, next); else store.delete(sid)
  emit()
}
/** The session's waiting comments (a stable array until they change). */
export const useReviews = (sid: string): ReviewItem[] => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => store.get(sid) ?? NONE)

/** "src/a.ts:12-15", "src/a.ts:12", "src/a.ts:12-15 (before the change)". */
export function refOf(i: ReviewItem): string {
  if (!i.path) return 'a reply'
  const r = i.start === undefined ? '' : i.end !== undefined && i.end !== i.start ? `:${i.start}-${i.end}` : `:${i.start}`
  return `${i.path}${r}${i.old ? ' (before the change)' : ''}`
}

/** The message the agent reads: each comment with its file:line and the lines, then the owner's own words. */
export function withReviews(text: string, items: ReviewItem[]): string {
  if (!items.length) return text
  const body = items.map((i) => {
    const fence = '`'.repeat(Math.max(3, ...[...i.excerpt.matchAll(/`+/g)].map((m) => m[0].length + 1)))
    return `${i.kind === 'comment' ? 'Comment' : 'Quote'} on ${refOf(i)}:\n${fence}\n${i.excerpt}\n${fence}${i.comment ? `\n${i.comment}` : ''}`
  }).join('\n\n')
  return text ? `${body}\n\n${text}` : body
}

/** The 1-based line a character offset falls on. */
export const lineAt = (text: string, offset: number): number => { let n = 1; for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) n++; return n }
