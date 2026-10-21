/** Cheap gate: only load the math plugins when the text could contain math. */
export const containsMath = (t: string): boolean => /\$|\\\(|\\\[/.test(t)

const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/
// $...$ is math only when the opening $ hugs text and the closing $ does too and is not followed by a digit ("$5 and $6" is prose).
const INLINE = /(?<![\\$])\$(?![\s$])((?:[^$\n\\]|\\.)*?[^\s$\\])\$(?![\d$])/g

/** Make remark-math see only real math: \(..\) and \[..\] become $..$ and $$..$$, stray dollar signs (prices) are escaped, code is untouched. */
export function prepMath(text: string): string {
  return text.split(CODE).map((seg, i) => {
    if (i % 2) return seg
    seg = seg.replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `$$\n${m.trim()}\n$$`).replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => `$${m}$`)
    return seg.split(/(\$\$[\s\S]+?\$\$)/).map((part, j) => {
      if (j % 2) return part
      const kept: string[] = []
      const stash = part.replace(INLINE, (m) => `\u0000${kept.push(m) - 1}\u0000`)
      return stash.replace(/(?<!\\)\$/g, () => '\\$').replace(/\u0000(\d+)\u0000/g, (_, n: string) => kept[Number(n)]!)
    }).join('')
  }).join('')
}

/** Is the fenced block ending at `endOffset` (from the markdown AST) closed? A streaming reply can end mid-fence; Mermaid renders only closed ones. */
export function mermaidClosed(text: string, endOffset: number): boolean {
  const line = text.slice(0, endOffset).trimEnd().split('\n').pop() ?? ''
  return /^\s{0,3}(`{3,}|~{3,})\s*$/.test(line)
}

/** Make mermaid's HTML-in-foreignObject SVG strictly XML-well-formed (it is loaded as image/svg+xml). */
export const xmlSafeSvg = (svg: string): string =>
  svg
    .replace(/<(br|hr|wbr|img|input)\b([^>]*?)\s*\/?>/gi, (_m, t: string, a: string) => `<${t}${a}/>`)
    .replace(/&nbsp;/g, '&#160;')
