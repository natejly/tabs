// An element marked data-own-scroll keeps its own position and is skipped here.
// Tabs that are unmounted when hidden (threads, files, canvases) get their scroll positions back: saved when the pane goes, restored when it returns.
const saved = new Map<string, { path: number[]; top: number; left: number }[]>()
const MAX = 200

const pathOf = (root: Element, el: Element): number[] => { const p: number[] = []; for (let n: Element | null = el; n && n !== root; n = n.parentElement) p.unshift([...(n.parentElement?.children ?? [])].indexOf(n)); return p }
const at = (root: Element, path: number[]): Element | null => path.reduce<Element | null>((e, i) => e?.children[i] ?? null, root)

/** Remember every scrolled element under `root` (by its position in the tree). */
export function saveScroll(id: string, root: Element): void {
  const out: { path: number[]; top: number; left: number }[] = []
  for (const el of root.querySelectorAll('*')) if ((el.scrollTop > 0 || el.scrollLeft > 0) && !el.hasAttribute('data-own-scroll')) out.push({ path: pathOf(root, el), top: el.scrollTop, left: el.scrollLeft })
  if (out.length) saved.set(id, out); else saved.delete(id)
  for (const k of [...saved.keys()].slice(0, Math.max(0, saved.size - MAX))) saved.delete(k)
}
/** Put them back. Content often arrives after mount (a transcript), so it retries for a short while and stops as soon as the owner scrolls. */
export function restoreScroll(id: string, root: Element): () => void {
  const want = saved.get(id)
  if (!want) return () => {}
  let tries = 0, stop = false
  const done = () => { stop = true; saved.delete(id) }
  root.addEventListener('wheel', done, { once: true, passive: true }); root.addEventListener('pointerdown', done, { once: true })
  const step = () => {
    if (stop) return
    let ok = true
    for (const s of want) { const el = at(root, s.path); if (!el) { ok = false; continue } el.scrollTop = s.top; el.scrollLeft = s.left; if (Math.abs(el.scrollTop - s.top) > 2) ok = false }
    if (!ok && ++tries < 30) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
  return () => { stop = true; root.removeEventListener('wheel', done); root.removeEventListener('pointerdown', done) }
}
