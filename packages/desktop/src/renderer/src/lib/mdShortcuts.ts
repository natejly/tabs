// Markdown editing shortcuts as pure text transforms ({text, from, to} -> {text, from, to}); null = not applicable (the editor's default runs).
export interface Sel { text: string; from: number; to: number }
export type Shortcut = 'bold' | 'italic' | 'link' | 'code' | 'strike' | 'ol' | 'ul' | 'quote' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'

const splice = (s: Sel, a: number, b: number, ins: string, from: number, to: number): Sel => ({ text: s.text.slice(0, a) + ins + s.text.slice(b), from, to })

/** Wrap the selection in a marker pair, or take it off when it is already there (around the selection, or inside it). */
export function wrap(s: Sel, open: string, close = open): Sel {
  const { text, from, to } = s
  const sel = text.slice(from, to)
  if (text.slice(from - open.length, from) === open && text.slice(to, to + close.length) === close && from >= open.length)
    return splice(s, from - open.length, to + close.length, sel, from - open.length, to - open.length)
  if (sel.length >= open.length + close.length && sel.startsWith(open) && sel.endsWith(close))
    return splice(s, from, to, sel.slice(open.length, sel.length - close.length), from, to - open.length - close.length)
  return splice(s, from, to, open + sel + close, from + open.length, to + open.length)
}
/** Typing a marker over a selection wraps it (no toggle). */
export const wrapOver = (s: Sel, ch: string): Sel => splice(s, s.from, s.to, ch + s.text.slice(s.from, s.to) + ch, s.from + 1, s.to + 1)

const LINK = /^\[([^\]]*)\]\(([^)]*)\)$/
/** [text](url) with `url` selected; applied to a whole link it gives back the text. */
export function link(s: Sel): Sel {
  const sel = s.text.slice(s.from, s.to)
  const m = LINK.exec(sel)
  if (m) return splice(s, s.from, s.to, m[1]!, s.from, s.from + m[1]!.length)
  if (!sel) return splice(s, s.from, s.to, '[](url)', s.from + 1, s.from + 1)
  const a = s.from + sel.length + 3
  return splice(s, s.from, s.to, `[${sel}](url)`, a, a + 3)
}

const lineStart = (t: string, i: number) => t.lastIndexOf('\n', i - 1) + 1
const lineEnd = (t: string, i: number) => { const e = t.indexOf('\n', i); return e < 0 ? t.length : e }
/** Rewrite every line the selection touches; the selection keeps its place. */
function lines(s: Sel, fn: (ls: string[]) => string[]): Sel {
  const a = lineStart(s.text, s.from), b = lineEnd(s.text, s.to)
  const old = s.text.slice(a, b).split('\n'), next = fn(old)
  const out = next.join('\n')
  const dFirst = next[0]!.length - old[0]!.length, dAll = out.length - (b - a)
  return splice(s, a, b, out, Math.max(a, s.from + dFirst), Math.max(a, s.to + dAll))
}
const LIST = /^(\s*)(?:([-*+])|(\d+)[.)])\s+/
const strip = (l: string) => l.replace(/^(\s*)(?:[-*+]|\d+[.)])\s+/, '$1')

/** Bullet or numbered list on the selected lines; off when every line already has that kind, the other kind is swapped. */
export function list(s: Sel, ordered: boolean): Sel {
  return lines(s, (ls) => {
    const has = (l: string) => { const m = LIST.exec(l); return !!m && (ordered ? !!m[3] : !!m[2]) }
    const content = ls.filter((l) => l.trim())
    if (content.length && content.every(has)) return ls.map(strip)
    let n = 0
    return ls.map((l) => (l.trim() || ls.length === 1 ? strip(l).replace(/^(\s*)/, '$1' + (ordered ? `${++n}. ` : '- ')) : l))
  })
}

/** "> " on the selected lines; off when all have it. */
export function quote(s: Sel): Sel {
  return lines(s, (ls) => {
    const content = ls.filter((l) => l.trim())
    return content.length && content.every((l) => /^\s*> ?/.test(l)) ? ls.map((l) => l.replace(/^(\s*)> ?/, '$1')) : ls.map((l) => (l.trim() || ls.length === 1 ? l.replace(/^(\s*)(?:> ?)?/, '$1> ') : l))
  })
}

/** Heading level n on the selected lines; the same level again removes it. */
export function heading(s: Sel, n: number): Sel {
  const mark = '#'.repeat(n) + ' '
  return lines(s, (ls) => {
    const c = ls.filter((l) => l.trim()), same = c.length > 0 && c.every((l) => l.startsWith(mark))
    return ls.map((l) => { const bare = l.replace(/^#{1,6}\s+/, ''); return same ? bare : l.trim() || ls.length === 1 ? mark + bare : l })
  })
}

/** Tab / Shift-Tab on list items: nest by the width of the item's marker, or lift. Null when a selected line is not a list item. */
export function indent(s: Sel, out: boolean): Sel | null {
  const a = lineStart(s.text, s.from), b = lineEnd(s.text, s.to)
  const ls = s.text.slice(a, b).split('\n')
  if (!ls.every((l) => LIST.test(l))) return null
  return lines(s, (xs) => xs.map((l) => {
    const m = LIST.exec(l)!, unit = m[3] ? ' '.repeat(3) : '  '
    return out ? l.replace(new RegExp(`^ {1,${unit.length}}|^\\t`), '') : unit + l
  }))
}

const ITEM = /^(\s*)(?:([-*+])|(\d+)([.)]))\s+(\[[ xX]\]\s+)?/
/** Enter inside a list item: continue the list (numbers count up, task boxes reset); on an empty item it ends the list. Null elsewhere. */
export function enter(s: Sel): Sel | null {
  if (s.from !== s.to) return null
  const a = lineStart(s.text, s.from), e = lineEnd(s.text, s.from)
  const line = s.text.slice(a, e), m = ITEM.exec(line)
  if (!m || s.from - a < m[0].length || (s.from - a === m[0].length && line.length > m[0].length)) return null // caret in the marker, or right before the content
  if (line.length === m[0].length) return splice(s, a, e, '', a, a) // empty item: drop the marker
  const mark = m[1]! + (m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2]!) + ' ' + (m[5] ? '[ ] ' : '')
  const at = s.from
  return splice(s, at, at, '\n' + mark, at + 1 + mark.length, at + 1 + mark.length)
}

/** Which shortcut a keydown is, by `code` (Shift+7 and Shift+. give other `key`s on a US layout). */
export function shortcutFor(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): Shortcut | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null
  const d = /^Digit([1-6])$/.exec(e.code)
  if (e.shiftKey) return e.code === 'Digit7' ? 'ol' : e.code === 'Digit8' ? 'ul' : e.code === 'Period' ? 'quote' : e.code === 'KeyX' ? 'strike' : null
  if (d) return `h${d[1]}` as Shortcut
  return ({ KeyB: 'bold', KeyI: 'italic', KeyK: 'link', KeyE: 'code' } as Record<string, Shortcut>)[e.code] ?? null
}

export function apply(name: Shortcut, s: Sel): Sel {
  switch (name) {
    case 'bold': return wrap(s, '**')
    case 'italic': return wrap(s, '_')
    case 'code': return wrap(s, '`')
    case 'strike': return wrap(s, '~~')
    case 'link': return link(s)
    case 'ol': return list(s, true)
    case 'ul': return list(s, false)
    case 'quote': return quote(s)
    default: return heading(s, Number(name[1]))
  }
}
