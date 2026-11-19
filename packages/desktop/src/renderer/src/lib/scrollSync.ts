/** Split-view scroll mapping: a rendered block's top offset for each source start line. Pure so it's unit-tested. */
export interface Anchor { line: number; top: number }

/** Preview offset for a (fractional) source line. Anchors sorted by line; clamps outside the first and last (callers add bookends). */
export function toPreview(a: Anchor[], line: number): number {
  if (!a.length) return 0
  if (line <= a[0]!.line) return a[0]!.top
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!, n = a[i]!
    if (line <= n.line) return n.line === p.line ? n.top : p.top + ((line - p.line) / (n.line - p.line)) * (n.top - p.top)
  }
  return a.at(-1)!.top
}

/** Inverse: the fractional source line at a preview offset. */
export function toLine(a: Anchor[], top: number): number {
  if (!a.length) return 1
  if (top <= a[0]!.top) return a[0]!.line
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!, n = a[i]!
    if (top <= n.top) return n.top === p.top ? n.line : p.line + ((top - p.top) / (n.top - p.top)) * (n.line - p.line)
  }
  return a.at(-1)!.line
}
