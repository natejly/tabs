// Rich composer text rules, as pure transforms like mdShortcuts: the box holds the exact Markdown the agent receives, and these decide what Enter, Shift+Enter, Tab and a code fence do.
import { enter, indent, type Sel } from './mdShortcuts'

const FENCE = /^(\s*)(`{3,}|~{3,})([^`\s]*)\s*$/
const lineStart = (t: string, i: number) => t.lastIndexOf('\n', i - 1) + 1
const lineEnd = (t: string, i: number) => { const e = t.indexOf('\n', i); return e < 0 ? t.length : e }
const put = (s: Sel, at: number, ins: string, caret: number): Sel => ({ text: s.text.slice(0, at) + ins + s.text.slice(at), from: caret, to: caret })

/** Whether `pos` sits inside a fenced code block that is still open (the opening fence line is above it and no closing fence is). */
export function inFence(text: string, pos: number): boolean {
  let open: string | null = null
  for (const l of text.slice(0, lineStart(text, pos)).split('\n')) {
    const m = FENCE.exec(l)
    if (!m) continue
    if (open === null) open = m[2]![0]!.repeat(3)
    else if (m[3] === '' && m[2]!.startsWith(open)) open = null
  }
  return open !== null
}

/** Enter on a line that is just an opening fence (three backticks and an optional language) closes the block and leaves the caret inside it. Null elsewhere. */
export function closeFence(s: Sel): Sel | null {
  if (s.from !== s.to) return null
  const a = lineStart(s.text, s.from), e = lineEnd(s.text, s.from)
  const m = FENCE.exec(s.text.slice(a, e))
  if (!m || s.from !== e || inFence(s.text, a)) return null // a closing fence, or the caret is not at the end of the line
  const at = e + 1
  return put(s, e, `\n\n${m[1]}${m[2]}`, at)
}

const QUOTE = /^(\s*(?:>\s?)+)/
/** A newline that does what Markdown writers expect: continue or leave a list or quote, keep the indent inside a code block, or just break the line. */
export function softEnter(s: Sel): Sel {
  const a = lineStart(s.text, s.from), e = lineEnd(s.text, s.from), line = s.text.slice(a, e)
  const fenced = closeFence(s)
  if (fenced) return fenced
  const sel: Sel = s.from === s.to ? s : { text: s.text.slice(0, s.from) + s.text.slice(s.to), from: s.from, to: s.from }
  if (inFence(sel.text, sel.from)) { const ind = /^\s*/.exec(line)![0]; return put(sel, sel.from, '\n' + ind, sel.from + 1 + ind.length) }
  const item = enter(sel)
  if (item) return item
  const q = QUOTE.exec(line)
  if (q && sel.from - a >= q[0].length) {
    if (line.length === q[0].length) return { text: sel.text.slice(0, a) + sel.text.slice(e), from: a, to: a } // an empty quote line ends the quote
    return put(sel, sel.from, '\n' + q[1], sel.from + 1 + q[1]!.length)
  }
  return put(sel, sel.from, '\n', sel.from + 1)
}

/** Tab / Shift+Tab: nest or lift a list item; two spaces in a code block; null elsewhere (focus keeps moving). */
export function tabKey(s: Sel, out: boolean): Sel | null {
  const nested = indent(s, out)
  if (nested) return nested
  if (!inFence(s.text, s.from) || s.from !== s.to) return null
  if (!out) return put(s, s.from, '  ', s.from + 2)
  const a = lineStart(s.text, s.from), cut = /^ {1,2}/.exec(s.text.slice(a, lineEnd(s.text, s.from)))?.[0].length ?? 0
  return cut ? { text: s.text.slice(0, a) + s.text.slice(a + cut), from: Math.max(a, s.from - cut), to: Math.max(a, s.from - cut) } : null
}

/** A fence's language, rewritten: the info string of the opening line that starts at `lineFrom`. Returns the new line. */
export const withLang = (line: string, lang: string): string => { const m = FENCE.exec(line); return m ? `${m[1]}${m[2]}${lang === 'text' ? '' : lang}` : line }
