// Fit the ghost into the editor's visible box. A host with a capped height (the composer's scroller is 180px) would otherwise cut the last ghost row at its edge, leaving half a row or a stray fragment. No DOM import: tests pass fakes.

export interface ClipEl {
  textContent: string | null
  style: { display: string }
  getClientRects(): ArrayLike<{ top: number; bottom: number }>
}

const FULL = new WeakMap<object, string>()

/** `els` are the ghost's pieces in document order (the inline first line, then one element per block line). Each is restored to its full text, then the pieces that do not fit above `limit` (a client y) are cut: the first piece that overflows is truncated at the last character that fits, followed by an ellipsis; later pieces are hidden. The accepted text is unchanged: this only changes what is drawn. Writes come first and reads after them, so the usual case (everything fits) forces one layout, not one per piece. */
export function clipGhost(els: ClipEl[], limit: number): void {
  for (const el of els) {
    if (!FULL.has(el)) FULL.set(el, el.textContent ?? '') // a widget's DOM is created with the full text
    const text = FULL.get(el) as string
    if (el.style.display !== '') el.style.display = ''
    if (el.textContent !== text) el.textContent = text
  }
  const bottom = (el: ClipEl) => { const r = el.getClientRects(); return r.length ? r[r.length - 1].bottom : 0 }
  const first = els.findIndex((el) => bottom(el) > limit)
  if (first < 0) return
  for (let i = first + 1; i < els.length; i++) els[i].style.display = 'none'
  const el = els[first]
  const text = FULL.get(el) as string
  const shown = (n: number) => text.slice(0, n).trimEnd() + '…'
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    el.textContent = shown(mid)
    if (bottom(el) <= limit) lo = mid
    else hi = mid - 1
  }
  if (lo === 0) el.style.display = 'none'
  else el.textContent = shown(lo)
}
