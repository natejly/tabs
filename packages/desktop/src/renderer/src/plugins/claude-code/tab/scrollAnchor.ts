import type { KeptScroll } from './viewKeep'

const offset = (row: Element, box: Element) => row.getBoundingClientRect().top - box.getBoundingClientRect().top
/** The first row still in view, and where it sits below the box's top. */
export function rowInView(box: Element): { seq: string; off: number } | undefined {
  const top = box.getBoundingClientRect().top
  for (const row of box.querySelectorAll<HTMLElement>('[data-seq]')) {
    const r = row.getBoundingClientRect()
    if (r.height && r.bottom > top) return { seq: row.dataset.seq!, off: r.top - top }
  }
  return undefined
}
/** Put the kept row back where it was; false when it is not drawn (the pixel position then stands). */
export function seekRow(box: Element, k: KeptScroll): boolean {
  const row = k.seq === undefined ? null : box.querySelector(`[data-seq="${k.seq}"]`)
  if (!row) return false
  box.scrollTop += offset(row, box) - (k.off ?? 0)
  return true
}
