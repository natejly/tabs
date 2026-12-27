/**
 * Line-command grammar (see THIRD_PARTY_NOTICES.md).
 * One command per line; a line is ready to run as soon as its newline arrives. Only the acting half of the grammar is here:
 * the voice, overlay-drawing, pointer-lane and task-list verbs are refused with a reason the planner reads next turn.
 *
 *   move X Y            click X Y [left|right|middle] [xN]     double X Y
 *   drag X1 Y1 X2 Y2    scroll X Y DX DY                        type "text"
 *   press KEY[+KEY]     hold KEY | release KEY                  wait MS
 *   hold mouse [left|right|middle] | release mouse
 *   inspect X Y W H     say "short reply"   note "text"         done "summary"
 *   press #N | click #N   type #N "text"   focus #N             (element N of the list the planner was shown)
 */

export type Button = 'left' | 'right' | 'middle'

export type Command =
  | { verb: 'move'; x: number; y: number; raw: string }
  | { verb: 'click'; x: number; y: number; button: Button; count: 1 | 2 | 3; raw: string }
  | { verb: 'drag'; x: number; y: number; toX: number; toY: number; raw: string }
  | { verb: 'scroll'; x: number; y: number; dx: number; dy: number; raw: string }
  | { verb: 'type'; text: string; raw: string }
  | { verb: 'press'; keys: string[]; raw: string }
  | { verb: 'hold' | 'release'; key: string; raw: string }
  | { verb: 'hold_mouse' | 'release_mouse'; button: Button; raw: string }
  | { verb: 'wait'; ms: number; raw: string }
  | { verb: 'inspect'; x: number; y: number; width: number; height: number; raw: string }
  | { verb: 'say' | 'note' | 'done'; text: string; raw: string }
  | { verb: 'el_press' | 'el_focus'; element: number; raw: string }
  | { verb: 'el_type'; element: number; text: string; raw: string }

export interface Rejected { rejected: true; raw: string; reason: string }
export type Parsed = Command | Rejected
export const isRejected = (p: Parsed): p is Rejected => 'rejected' in p

export const MAX_WAIT_MS = 10_000
export const MAX_TYPE_CHARS = 2_000
export const MAX_SAY_CHARS = 600
/** Commands that change the screen (the rest only look, wait or talk). */
export const MUTATING = new Set<Command['verb']>(['click', 'drag', 'scroll', 'type', 'press', 'hold', 'release', 'hold_mouse', 'release_mouse', 'el_press', 'el_focus', 'el_type'])

const ALIASES: Record<string, string> = {
  doubleclick: 'double', double_click: 'double', dblclick: 'double', rightclick: 'rightclick', right_click: 'rightclick',
  mouse_move: 'move', hover: 'move', key: 'press', hotkey: 'press', keypress: 'press', sleep: 'wait', finish: 'done', write: 'type', zoom: 'inspect',
}
const VERBS = new Set(['move', 'click', 'double', 'rightclick', 'drag', 'scroll', 'type', 'press', 'hold', 'release', 'wait', 'inspect', 'say', 'note', 'done', 'focus'])
/** Verbs that need voice, an overlay, a pointer model or a Mac app: named so the planner is told why instead of being ignored as prose. */
const NOT_HERE: Record<string, string> = {
  task: 'there is no task list here; just do the steps', point: 'there is no pointer lane here; use click X Y', open: 'open is not available here; use the browser address bar (press ctrl+l) or the desktop',
  copy: 'copy is not available here; use press ctrl+c', ink: 'drawing on the screen is not available here',
  box: 'drawing on the screen is not available here', circle: 'drawing on the screen is not available here', arrow: 'drawing on the screen is not available here',
  highlight: 'drawing on the screen is not available here', label: 'drawing on the screen is not available here', answer: 'use say "..." to answer',
}

const clean = (line: string): string =>
  line.replace(/^\s*(?:[-*•>]+\s*|\d+[.)]\s+)?`*/, '').replace(/`+\s*$/, '').trim()

const QUOTES = /["'“”„‘’]/g
/** The marks that may close what each one opened. A straight quote closes only itself, so curly ones inside it are text; a curly one may be closed by any of its kind. */
const CLOSERS: Record<string, string> = { '"': '"', "'": "'", '“': '”"“', '„': '“”"', '”': '”"', '‘': "’'", '’': "’'" }

/**
 * `s` as one quoted string with \n, \t, \" and \\ read; `inner`: there are unescaped quotes inside it, so where it ends is a guess;
 * `stray`: it has a backslash that belongs to none of those pairs. It stays in the text (only one before some other quote mark is dropped), but whether it was meant is a guess.
 * Otherwise what it is instead: no quote at the start (`bare`), none that closes it (`open`: the reply was cut mid-line), or words behind the last one (`after`). Never the text up to some quote: a line is taken whole or not at all.
 */
function quoted(s: string): { text: string; inner: boolean; stray: boolean } | 'bare' | 'open' | 'after' {
  const close = CLOSERS[s[0] ?? '']
  if (!close) return 'bare'
  let text = ''
  let inner = false, stray = false
  for (let i = 1; i < s.length; i++) {
    const c = s[i]!
    if (c === '\\' && i + 1 < s.length) {
      const n = s[++i]!
      const plain = n === '\\' || n === s[0] || close.includes(n)
      if (!plain && n !== 'n' && n !== 't') stray = true
      text += n === 'n' ? '\n' : n === 't' ? '\t' : plain || CLOSERS[n] ? n : `\\${n}`
      continue
    }
    if (close.includes(c)) {
      if (i === s.length - 1) return { text, inner, stray }
      inner = true
    }
    text += c
  }
  return inner ? 'after' : 'open'
}
/** Text to type, or why the line is refused. Prose such as "type the name" must not be typed, and neither must half a text. */
function typed(s: string): { text: string } | { why: string } {
  const q = quoted(s)
  if (q === 'after' || (typeof q === 'object' && q.inner)) return { why: 'takes one text in quotes and nothing after it; write \\" for a quote inside the text' }
  if (typeof q === 'string' || !q.text) return { why: 'needs the text in quotes, opened and closed on one line' }
  if (q.stray) return { why: 'has a backslash that can be read two ways; write \\\\ for a backslash, \\n for a new line and \\t for a tab, and put one before a quote only when the text is in that kind of quotes' }
  return q.text.length > MAX_TYPE_CHARS ? { why: `is limited to ${MAX_TYPE_CHARS} characters` } : q
}

const nums = (s: string, n: number): number[] | undefined => {
  const parts = s.replace(/[(),]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (parts.length < n) return undefined
  const out = parts.slice(0, n).map(Number)
  return out.every((v) => Number.isFinite(v)) ? out.map(Math.round) : undefined
}
/** The words after the first `n`. One that means nothing here refuses the line: it said something the action would not do. */
const tail = (s: string, n: number): string[] => s.replace(/[(),]/g, ' ').trim().split(/\s+/).filter(Boolean).slice(n)

export interface ParseOpts { width: number; height: number; /** Element numbers the planner was shown; element lines naming another are refused. Undefined: no list this turn. */ elements?: ReadonlySet<number> }

/** One line as a command, a rejection (a verb with bad arguments), or undefined for prose and blank lines. */
export function parseLine(line: string, o: ParseOpts): Parsed | undefined {
  const raw = clean(line)
  if (!raw || raw.startsWith('```') || raw.startsWith('#') || raw.startsWith('//')) return undefined
  const m = /^([A-Za-z_]+)\s*(.*)$/s.exec(raw)
  if (!m) return undefined
  let verb = m[1]!.toLowerCase()
  verb = ALIASES[verb] ?? verb
  const rest = m[2]!.trim()
  const no = (reason: string): Rejected => ({ rejected: true, raw, reason })
  if (NOT_HERE[verb] && /^["'“”„‘’#\d(]|^(add|activate|done)\b/.test(rest)) return no(NOT_HERE[verb]!)
  if (!VERBS.has(verb)) return undefined
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < o.width && y < o.height
  const extra = (n: number): Rejected | undefined => (tail(rest, n).length ? no(`${verb} takes ${n} numbers and nothing after them`) : undefined)
  const outside = `coordinates must be inside the ${o.width}x${o.height} screenshot`

  const el = /^#(\d{1,6})\b\s*(.*)$/s.exec(rest)
  if (el) {
    const n = Number(el[1])
    if (!['press', 'click', 'type', 'focus'].includes(verb)) return no(`${verb} does not take an element number`)
    if (!o.elements) return no('no element list was shown this turn; use coordinates')
    if (!o.elements.has(n)) return no(`there is no element #${n} in the list`)
    if (verb === 'type') {
      const q = typed(el[2]!.trim())
      if ('why' in q) return no(`type #N ${q.why}`)
      return { verb: 'el_type', element: n, text: q.text, raw }
    }
    if (el[2]!.replace(/[.,;:)]+$/, '')) return no(`${verb} #N takes nothing after the number; for another button or a double click use click X Y right or click X Y x2`)
    return { verb: verb === 'focus' ? 'el_focus' : 'el_press', element: n, raw }
  }

  switch (verb) {
    case 'move': {
      const v = nums(rest, 2)
      if (!v) return no('move needs X Y')
      if (extra(2)) return extra(2)
      return inside(v[0]!, v[1]!) ? { verb: 'move', x: v[0]!, y: v[1]!, raw } : no(outside)
    }
    case 'click': case 'double': case 'rightclick': {
      const v = nums(rest, 2)
      if (!v) return no(`${verb} needs X Y`)
      if (!inside(v[0]!, v[1]!)) return no(outside)
      let button: Button = verb === 'rightclick' ? 'right' : 'left'
      let count = verb === 'double' ? 2 : 1
      for (const w of tail(rest, 2).map((t) => t.toLowerCase())) {
        if (w === 'left' || w === 'right' || w === 'middle') button = w
        else if (/^x[1-3]$/.test(w)) count = Number(w[1])
        else return no(`unknown click option "${w}" (use left, right, middle or x2, x3)`)
      }
      if (count > 1 && button !== 'left') return no('only the left button can click more than once')
      return { verb: 'click', x: v[0]!, y: v[1]!, button, count: count as 1 | 2 | 3, raw }
    }
    case 'drag': {
      const v = nums(rest, 4)
      if (!v) return no('drag needs X1 Y1 X2 Y2')
      if (extra(4)) return extra(4)
      return inside(v[0]!, v[1]!) && inside(v[2]!, v[3]!) ? { verb: 'drag', x: v[0]!, y: v[1]!, toX: v[2]!, toY: v[3]!, raw } : no(outside)
    }
    case 'scroll': {
      const v = nums(rest, 4)
      if (!v) return no('scroll needs X Y DX DY')
      if (extra(4)) return extra(4)
      if (!inside(v[0]!, v[1]!)) return no(outside)
      if (!v[2] && !v[3]) return no('scroll needs a non-zero DX or DY')
      return { verb: 'scroll', x: v[0]!, y: v[1]!, dx: v[2]!, dy: v[3]!, raw }
    }
    case 'type': {
      const q = typed(rest)
      if ('why' in q) return no(`type ${q.why}`)
      return { verb: 'type', text: q.text, raw }
    }
    case 'press': {
      const keys = rest.replace(QUOTES, '').split('+').map((k) => k.trim().toLowerCase())
      if (keys.length > 1 && !keys.at(-1) && !keys.at(-2)) keys.splice(-2, 2, 'plus') // ctrl++, or + alone
      if (keys.length > 5 || !keys.every((k) => /^[a-z0-9_\-=.,/\\;'[\]`]{1,20}$/.test(k))) return no('press needs KEY or KEY+KEY with no key missing, e.g. press ctrl+l; the + key is called plus')
      return { verb: 'press', keys, raw }
    }
    case 'hold': case 'release': {
      const words = rest.replace(QUOTES, '').toLowerCase().split(/\s+/).filter(Boolean)
      if (words[0] === 'mouse') {
        const b = words[1] ?? 'left'
        if (words.length > 2) return no(`${verb} mouse takes one button and nothing after it`)
        if (b !== 'left' && b !== 'right' && b !== 'middle') return no(`${verb} mouse takes left, right or middle`)
        return { verb: verb === 'hold' ? 'hold_mouse' : 'release_mouse', button: b, raw }
      }
      if (words.length !== 1 || !/^[a-z0-9_]{1,20}$/.test(words[0]!)) return no(`${verb} needs one key, or "mouse"`)
      return { verb, key: words[0]!, raw }
    }
    case 'wait': {
      const v = nums(rest.replace(/\s*ms$/i, ''), 1)
      if (!v || v[0]! < 0 || tail(rest.replace(/\s*ms$/i, ''), 1).length) return no('wait needs milliseconds, e.g. wait 2000')
      return { verb: 'wait', ms: Math.min(v[0]!, MAX_WAIT_MS), raw }
    }
    case 'inspect': {
      const v = nums(rest, 4)
      if (!v) return no('inspect needs X Y W H')
      if (extra(4)) return extra(4)
      const [x, y, w, h] = v as [number, number, number, number]
      if (!inside(x, y) || w < 16 || h < 16 || x + w > o.width || y + h > o.height) return no(`inspect needs a region of at least 16x16 inside the ${o.width}x${o.height} screenshot`)
      return { verb: 'inspect', x, y, width: w, height: h, raw }
    }
    case 'say': case 'note': case 'done': {
      const q = quoted(rest)
      if (q === 'open' || (!rest && verb !== 'done')) return no(`${verb} needs the text in quotes, opened and closed on one line`)
      const text = typeof q === 'string' ? rest : q.text // no quotes, or words behind them: the line as it stands
      return { verb, text: text.length > MAX_SAY_CHARS ? `${text.slice(0, MAX_SAY_CHARS - 1)}…` : text, raw }
    }
    case 'focus': return no('focus needs an element number: focus #N')
  }
  return undefined
}

/** Incremental parser: feed it the reply as it streams and get each command the moment its line is complete. */
export class LineParser {
  buffer = ''
  /** Lines that were not commands (ignored, kept for the log). */
  prose: string[] = []
  constructor(private o: ParseOpts) {}
  feed(chunk: string): Parsed[] {
    this.buffer += chunk
    const out: Parsed[] = []
    for (;;) {
      const i = this.buffer.indexOf('\n')
      if (i < 0) break
      const line = this.buffer.slice(0, i)
      this.buffer = this.buffer.slice(i + 1)
      this.take(line, out)
    }
    return out
  }
  /** The reply ended: the last line has no newline. */
  flush(): Parsed[] {
    const out: Parsed[] = []
    const line = this.buffer
    this.buffer = ''
    this.take(line, out)
    return out
  }
  private take(line: string, out: Parsed[]): void {
    if (!line.trim()) return
    const p = parseLine(line, this.o)
    if (p) out.push(p)
    else this.prose.push(line.trim().slice(0, 200))
  }
}
