// Fit the ghost into the editor's visible box. A host with a capped height (the composer's scroller is 180px) would otherwise cut the last ghost row at its edge, leaving half a row or a stray fragment. No DOM import: tests pass fakes.

export interface ClipEl {
  textContent: string | null
  style: { display: string }
  getClientRects(): ArrayLike<{ top: number; bottom: number }>
}

const FULL = new WeakMap<object, string>()

/** `els` are the ghost's pieces in document order (the inline first line, then one element per block line). Each is restored to its full text, then the pieces that do not fit above `limit` (a client y) are cut: the first piece that overflows is truncated at the last character that fits, followed by an ellipsis; later pieces are hidden. The accepted text is unchanged: this only changes what is drawn. */
export function clipGhost(els: ClipEl[], limit: number): void {
  let cut = false
  for (const el of els) {
    if (!FULL.has(el)) FULL.set(el, el.textContent ?? '') // a widget's DOM is created with the full text
    const text = FULL.get(el) as string
    el.style.display = ''
    el.textContent = text
    if (cut) { el.style.display = 'none'; continue }
    const bottom = () => { const r = el.getClientRects(); return r.length ? r[r.length - 1].bottom : 0 }
    if (bottom() <= limit) continue
    cut = true
    const shown = (n: number) => text.slice(0, n).trimEnd() + '…'
    let lo = 0
    let hi = text.length
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      el.textContent = shown(mid)
      if (bottom() <= limit) lo = mid
      else hi = mid - 1
    }
    if (lo === 0) el.style.display = 'none'
    else el.textContent = shown(lo)
  }
}
