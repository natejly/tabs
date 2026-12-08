// Per-block markdown style, sniffed from the block's own source so a fresh serialization looks like its neighbours.
// Pure function of the source text: load-time _sig and edit-time output must agree.
import { unified } from 'unified'
import remarkStringify from 'remark-stringify'
import remarkGfm from 'remark-gfm'

export type Align = 'left' | 'right' | 'center' | null
export interface Style {
  bullet: '-' | '*' | '+'
  ordered: '.' | ')'
  emphasis: '*' | '_'
  strong: '*' | '_'
  fence: '`' | '~'
  rule: '-' | '*' | '_'
  ruleSpaces: boolean
  ruleRepetition: number
  increment: boolean
  loose: boolean
  hardSpaces: boolean
  tablePad: boolean
  tableAlign: boolean
  aligns: Align[]
}

export const DEFAULT_STYLE: Style = {
  bullet: '-', ordered: '.', emphasis: '*', strong: '*', fence: '`', rule: '-', ruleSpaces: false, ruleRepetition: 3,
  increment: true, loose: false, hardSpaces: false, tablePad: true, tableAlign: true, aligns: [],
}

const SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

export function detectStyle(src: string | null | undefined): Style {
  if (!src) return DEFAULT_STYLE
  const s: Style = { ...DEFAULT_STYLE }
  const bullet = /^\s*([-*+])[ \t]/m.exec(src)
  if (bullet) s.bullet = bullet[1] as Style['bullet']
  if (/^\s*\d+\)[ \t]/m.test(src)) s.ordered = ')'
  const nums = [...src.matchAll(/^\s*(\d+)[.)][ \t]/gm)].slice(0, 2).map((m) => m[1])
  if (nums.length === 2 && nums[0] === nums[1]) s.increment = false
  if (!/(?<![\w*])\*[^*\s]/.test(src) && /(?<![\w_])_[^_\s]/.test(src)) s.emphasis = '_'
  if (!/\*\*[^*\s]/.test(src) && /(?<![\w_])__[^_\s]/.test(src)) s.strong = '_'
  if (/^\s*~{3,}/m.test(src) && !/^\s*`{3,}/m.test(src)) s.fence = '~'
  const rule = /^\s{0,3}([-*_])((?:[ \t]*\1){2,})[ \t]*$/m.exec(src)
  if (rule && !/^\s*[-*+]\s/.test(src)) {
    s.rule = rule[1] as Style['rule']
    s.ruleSpaces = /[ \t]/.test(rule[2]!)
    s.ruleRepetition = Math.max(3, 1 + rule[2]!.replace(/[ \t]/g, '').length)
  }
  s.loose = /\n[ \t]*\n[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(src)
  s.hardSpaces = /[^\s\\] {2,}\n/.test(src) && !/\\\n/.test(src)
  if (src.includes('|')) {
    const lines = src.split('\n')
    if (lines.length >= 2 && SEP.test(lines[1]!)) {
      s.tablePad = /\|[ \t]|[ \t]\|/.test(lines[0]!)
      s.tableAlign = lines.every((l) => l.length === lines[0]!.length)
      s.aligns = lines[1]!.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => {
        const t = c.trim()
        return t.startsWith(':') ? (t.endsWith(':') ? 'center' : 'left') : t.endsWith(':') ? 'right' : null
      })
    }
  }
  return s
}

// One stringifier per distinct option set: building a unified processor is the slow part.
const printers = new Map<string, ReturnType<typeof makePrinter>>()
function makePrinter(s: Style, esc: boolean) {
  return unified()
    .use(remarkGfm, { tablePipeAlign: s.tableAlign, tableCellPadding: s.tablePad })
    .use(remarkStringify, {
      bullet: s.bullet, bulletOrdered: s.ordered, emphasis: s.emphasis, strong: s.strong, fence: s.fence, fences: true,
      rule: s.rule, ruleSpaces: s.ruleSpaces, ruleRepetition: s.ruleRepetition, listItemIndent: 'one',
      incrementListMarker: s.increment, resourceLink: false,
      handlers: s.hardSpaces ? { break: () => '  \n' } : undefined,
      unsafe: esc ? [{ character: '$', inConstruct: 'phrasing' }] : undefined,
    })
}

/**
 * mdast -> markdown without the final newline to-markdown always adds.
 * `esc` writes every text `$` as `\$`: two bare dollars in one block could pair up as math when the text is read back.
 */
export function print(tree: unknown, s: Style, esc = false): string {
  const key = [esc, s.bullet, s.ordered, s.emphasis, s.strong, s.fence, s.rule, s.ruleSpaces, s.ruleRepetition, s.increment, s.hardSpaces, s.tablePad, s.tableAlign].join('|')
  let p = printers.get(key)
  if (!p) printers.set(key, (p = makePrinter(s, esc)))
  const out = p.stringify(tree as never)
  return out.endsWith('\n') ? out.slice(0, -1) : out
}
