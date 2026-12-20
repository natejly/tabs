// Pure text helpers for the read aloud player: the words of a rendered reply with a map back to its DOM text nodes, word and sentence seeking.

export interface TextMap { text: string; nodes: { node: Text; start: number }[] }
const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,tr,div,section,article'
const SKIP = 'pre,button,svg,[aria-hidden="true"],.md-anchor,.sr-only'

/** The speakable text of a rendered reply and where each text node sits in it. Code blocks are skipped; blocks are separated by a space so words never fuse. */
export function domTextMap(root: Element): TextMap {
  const nodes: TextMap['nodes'] = []
  let text = ''
  let lastBlock: Element | null = null
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = n as Text, p = t.parentElement
    if (!p || p.closest(SKIP) || !t.data.trim()) continue
    const block = p.closest(BLOCK)
    if (text && block !== lastBlock && !/\s$/.test(text)) text += ' '
    lastBlock = block
    nodes.push({ node: t, start: text.length })
    text += t.data
  }
  return { text, nodes }
}

/** The DOM range for characters [from, to) of the map's text, or null when it falls outside every node. */
export function rangeFor(map: TextMap, from: number, to: number): Range | null {
  const at = (i: number, end: boolean) => {
    for (let k = map.nodes.length - 1; k >= 0; k--) {
      const { node, start } = map.nodes[k]!
      if (i >= start && (end ? i <= start + node.data.length : i < start + node.data.length)) return { node, offset: i - start }
    }
    return null
  }
  const a = at(from, false), b = at(Math.max(from, to), true)
  if (!a || !b) return null
  const r = document.createRange()
  r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset)
  return r
}

/** The index in the map's text of a DOM position (a click), or -1 when the node is not part of it. */
export function indexOf(map: TextMap, node: Node, offset: number): number {
  const hit = map.nodes.find((n) => n.node === node)
  return hit ? hit.start + offset : -1
}

/** Start of the word containing (or next after) `i`. */
export function wordStart(text: string, i: number): number {
  let s = Math.max(0, Math.min(i, text.length))
  while (s > 0 && /\S/.test(text[s - 1]!)) s--
  return s
}

/** Sentence starts: 0 and each first non-space after . ! ? or a newline. */
export function sentenceStarts(text: string): number[] {
  const out = [0]
  const re = /[.!?]+["')\]]*\s+|\n+/g
  for (let m = re.exec(text); m; m = re.exec(text)) { const s = m.index + m[0].length; if (s < text.length) out.push(s) }
  return out
}

/** Where to restart when jumping a sentence: back goes to the start of this sentence, or the previous one when we are within the first words of it. */
export function seekSentence(text: string, i: number, dir: -1 | 1): number {
  const starts = sentenceStarts(text)
  if (dir === 1) return starts.find((s) => s > i) ?? i
  const cur = [...starts].reverse().find((s) => s <= i) ?? 0
  if (i - cur > 12) return cur
  return [...starts].reverse().find((s) => s < cur) ?? 0
}

export const READ_RATES = [0.75, 1, 1.25, 1.5] as const
export const rateLabel = (r: number) => `${r}x`
