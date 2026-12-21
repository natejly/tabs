/** Find in thread: the DOM side. The server lists which messages match (the full history); this paints the matches that are on screen with the CSS Custom Highlight API. */
const ALL = 'thread-find', CUR = 'thread-find-current'

/** Ranges of every case-insensitive occurrence of `q` in the text nodes under `root`. */
export function rangesIn(root: Node, q: string): Range[] {
  const needle = q.toLowerCase(), out: Range[] = []
  if (!needle) return out
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = (n.nodeValue ?? '').toLowerCase()
    for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + needle.length)) {
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + needle.length); out.push(r)
    }
  }
  return out
}

/** Paint `all` (soft) and the first of `current` (strong); returns the element to scroll to. No-op where the API is missing. */
export function paint(all: Range[], current: Range[]): Element | null {
  const h = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  const H = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (h && H) { h.set(ALL, new H(...all)); h.set(CUR, new H(...current.slice(0, 1))) }
  const first = current[0]
  return first ? (first.startContainer.parentElement) : null
}

export function clearPaint(): void {
  const h = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  h?.delete(ALL); h?.delete(CUR)
}
