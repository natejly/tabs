/*
 * Type-to-select: buffers printable keys, matches labels by folded prefix, cycles on a repeated letter.
 *
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/utils/typeaheadMatch.ts   foldForTypeahead, nextTypeaheadBuffer, typeaheadPrefixMatch, findTypeaheadMatch (verbatim logic)
 *   packages/core/src/hooks/useTypeahead.ts     the hook (as a pure `createTypeahead` plus a thin React wrapper)
 * Changes: the React hook is split into a clock-injectable core so it is testable without a DOM. See THIRD_PARTY_NOTICES.md.
 */
import { useEffect, useRef } from 'react'

const COMBINING = /[\u0300-\u036f]/g
const STROKED: Record<string, string> = { đ: 'd', Đ: 'd', ł: 'l', Ł: 'l', ø: 'o', Ø: 'o', ħ: 'h', Ħ: 'h', ŧ: 't', Ŧ: 't', ƀ: 'b', Ƀ: 'b', ı: 'i' }
const STROKED_CHARS = /[đĐłŁøØħĦŧŦƀɃı]/g
const MARKED = /[đĐłŁøØħĦŧŦƀɃıİ]/

/** Case, accents, six stroked Latin letters and Turkish ı folded away; the same in every locale. */
export function foldForTypeahead(text: string): string {
  return text.normalize('NFD').replace(COMBINING, '').replace(STROKED_CHARS, (c) => STROKED[c] ?? c).normalize('NFC').toLowerCase()
}

/** The buffer after one more key; null for a lone combining mark. Repeating the same letter keeps one letter so it cycles. */
export function nextTypeaheadBuffer(buffer: string, key: string): string | null {
  if (buffer.length === 0 && key !== ' ' && foldForTypeahead(key).length === 0) return null
  const same = buffer.length > 0 && buffer.split('').every((c) => foldForTypeahead(c) === foldForTypeahead(key))
  return same ? key : buffer + key
}

const exactFold = (t: string) => t.normalize('NFC').replace(/I/g, 'ı').replace(/İ/g, 'i').toLowerCase()
const hasMark = (t: string) => MARKED.test(t) || /[\u0300-\u036f]/.test(t.normalize('NFD'))

/** Whether `label` starts with `typed` under the fold; `exact` also requires the unfolded letters to match. */
export function typeaheadPrefixMatch(label: string, typed: string, exact = false): boolean {
  const l = label.trim()
  if (exact) return exactFold(l).startsWith(exactFold(typed))
  const t = foldForTypeahead(typed)
  return t.length > 0 && foldForTypeahead(l).startsWith(t)
}

/** First index in `order` whose label matches; a typed accent or stroke prefers an exact match anywhere in the order. */
export function findTypeaheadMatch(order: readonly number[], getLabel: (i: number) => string | null | undefined, typed: string): number {
  for (const exact of hasMark(typed) ? [true, false] : [false]) {
    for (const i of order) {
      const label = getLabel(i)
      if (label != null && typeaheadPrefixMatch(label, typed, exact)) return i
    }
  }
  return -1
}

const printable = (e: { key: string; ctrlKey: boolean; metaKey: boolean; isComposing?: boolean }) => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.isComposing && e.key !== ' '

export type TypeaheadOptions = {
  labels: () => readonly (string | null | undefined)[]
  current: () => number
  onMatch: (index: number) => void
  isDisabled?: (index: number) => boolean
  resetMs?: number
  now?: () => number
}
/**
 * Keydown handler core. Returns true when it consumed a printable key (caller should preventDefault). A bare space activates unless a buffer is live.
 * @example
 * const ta = createTypeahead({ labels, current, onMatch: focusIndex }); ta.onKeyDown(e)
 */
export function createTypeahead(o: TypeaheadOptions) {
  let buffer = '', last = 0
  const now = o.now ?? Date.now
  const reset = () => { buffer = '' }
  const onKeyDown = (e: { key: string; ctrlKey: boolean; metaKey: boolean; isComposing?: boolean }): boolean => {
    const t = now()
    if (t - last > (o.resetMs ?? 750)) buffer = ''
    const spaceMid = e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.isComposing && buffer.length > 0
    if (!printable(e) && !spaceMid) return false
    const next = nextTypeaheadBuffer(buffer, e.key)
    if (next == null) return false
    const labels = o.labels()
    if (!labels.length) return false
    buffer = next; last = t
    const cur = o.current(), count = labels.length
    const offset = cur >= 0 && next.length === 1 ? 1 : 0 // one letter walks to the NEXT match; a longer buffer refines in place
    const order: number[] = []
    for (let i = 0; i < count; i++) { const idx = (Math.max(cur, 0) + offset + i + count) % count; if (!o.isDisabled?.(idx)) order.push(idx) }
    const hit = findTypeaheadMatch(order, (i) => labels[i], next)
    if (hit >= 0) o.onMatch(hit)
    return true
  }
  return { onKeyDown, reset }
}

/**
 * React wrapper: a stable typeahead whose callbacks always see the latest props.
 * @example
 * const ta = useTypeahead({ labels: () => names, current: () => idx, onMatch: setIdx })
 */
export function useTypeahead(o: TypeaheadOptions) {
  const ref = useRef(o)
  ref.current = o
  const core = useRef<ReturnType<typeof createTypeahead>>()
  core.current ??= createTypeahead({ labels: () => ref.current.labels(), current: () => ref.current.current(), onMatch: (i) => ref.current.onMatch(i), isDisabled: (i) => ref.current.isDisabled?.(i) ?? false, resetMs: o.resetMs })
  useEffect(() => () => core.current?.reset(), [])
  return core.current
}
