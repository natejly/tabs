// Top-level markdown blocks by source range, for the live-preview editor (pure, unit-tested). Not a full parser: blank lines split blocks,
// except inside code fences and list items; headings, rules and a fence opening each stand alone.
export interface Block { from: number; to: number }

const LIST = /^\s*(?:[-*+]|\d+[.)])\s+/
const SINGLE = /^\s{0,3}(?:#{1,6}(?:\s|$)|([-*_])(?:\s*\1){2,}\s*$)/

export function splitBlocks(text: string): Block[] {
  const out: Block[] = []
  let cur: Block | null = null, fence: string | null = null, list = false, single = false, gap = false, pos = 0
  for (const line of text.split('\n')) {
    const end = pos + line.length
    if (fence) {
      cur!.to = end
      if (new RegExp(`^\\s*${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(line)) fence = null
    } else if (!line.trim()) gap = !!cur
    else {
      const f = /^\s*(`{3,}|~{3,})/.exec(line)
      const isList = LIST.test(line), one = SINGLE.test(line)
      const brk = !cur || (gap ? !(list && (isList || /^\s{2,}\S/.test(line))) : one || single || (!!f && !list))
      if (brk) { cur = { from: pos, to: end }; out.push(cur); list = isList; single = one } else cur!.to = end
      if (f) fence = f[1]!
      gap = false
    }
    pos = end + 1
  }
  return out
}

/**
 * Where in a block's markdown source a click on its rendered text lands (approximate): the clicked text node's own text if it appears in the
 * source, else the few characters before the click, else the same fraction through the source.
 */
export function caretFor(src: string, node: string, off: number, ratio: number): number {
  const i = node ? src.indexOf(node) : -1
  if (i >= 0) return i + off
  const head = node.slice(Math.max(0, off - 6), off)
  const j = head.length >= 3 ? src.indexOf(head) : -1
  return j >= 0 ? j + head.length : Math.round(src.length * Math.min(1, Math.max(0, ratio)))
}
