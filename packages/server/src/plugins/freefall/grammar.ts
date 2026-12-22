/**
 * Freefall's line-command grammar (github.com/walidboulanouar/freefall, MIT; see THIRD_PARTY_NOTICES.md), written again in TypeScript.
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
/** Freefall verbs that need its voice, overlay, pointer model or Mac app: named so the planner is told why instead of being ignored as prose. */
const NOT_HERE: Record<string, string> = {
  task: 'there is no task list here; just do the steps', point: 'there is no pointer lane here; use click X Y', open: 'open is not available here; use the browser address bar (press ctrl+l) or the desktop',
  copy: 'copy is not available here; use press ctrl+c', ink: 'drawing on the screen is not available here',
  box: 'drawing on the screen is not available here', circle: 'drawing on the screen is not available here', arrow: 'drawing on the screen is not available here',
  highlight: 'drawing on the screen is not available here', label: 'drawing on the screen is not available here', answer: 'use say "..." to answer',
}

const SMART: Record<string, string> = { '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'" }
const clean = (line: string): string =>
  line.replace(/[“”„‘’]/g, (c) => SMART[c]!).replace(/^\s*(?:[-*•>]+\s*|\d+[.)]\s+)?`*/, '').replace(/`+\s*$/, '').trim()

/** The quoted string at the start of `s` (with \n, \t, \" and \\ read), and what follows it. `bare`: an unquoted tail counts as the whole text (never for typing: prose such as "type the name" must not be typed). */
function quoted(s: string, bare = false): { text: string; rest: string } | undefined {
  const t = s.trim()
  const q = t[0]
  if (q !== '"' && q !== "'") return bare && t ? { text: t, rest: '' } : undefined
  let out = ''
  for (let i = 1; i < t.length; i++) {
    const c = t[i]!
    if (c === '\\' && i + 1 < t.length) {
      const n = t[++i]!
      out += n === 'n' ? '\n' : n === 't' ? '\t' : n
      continue
    }
    if (c === q) return { text: out, rest: t.slice(i + 1).trim() }
    out += c
  }
  return undefined // no closing quote: the reply was cut mid-line
}

const nums = (s: string, n: number): number[] | undefined => {
  const parts = s.replace(/[(),]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (parts.length < n) return undefined
  const out = parts.slice(0, n).map(Number)
  return out.every((v) => Number.isFinite(v)) ? out.map(Math.round) : undefined
}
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
  if (NOT_HERE[verb] && /^["'#\d(]|^(add|activate|done)\b/.test(rest)) return no(NOT_HERE[verb]!)
  if (!VERBS.has(verb)) return undefined
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < o.width && y < o.height
  const outside = `coordinates must be inside the ${o.width}x${o.height} screenshot`

  const el = /^#(\d{1,6})\b\s*(.*)$/s.exec(rest)
  if (el) {
    const n = Number(el[1])
    if (!['press', 'click', 'type', 'focus'].includes(verb)) return no(`${verb} does not take an element number`)
    if (!o.elements) return no('no element list was shown this turn; use coordinates')
    if (!o.elements.has(n)) return no(`there is no element #${n} in the list`)
    if (verb === 'type') {
      const q = quoted(el[2]!)
      if (!q || !q.text) return no('type #N needs the text in quotes')
      if (q.text.length > MAX_TYPE_CHARS) return no(`type is limited to ${MAX_TYPE_CHARS} characters`)
      return { verb: 'el_type', element: n, text: q.text, raw }
    }
    return { verb: verb === 'focus' ? 'el_focus' : 'el_press', element: n, raw }
  }

  switch (verb) {
    case 'move': {
      const v = nums(rest, 2)
      if (!v) return no('move needs X Y')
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
      return inside(v[0]!, v[1]!) && inside(v[2]!, v[3]!) ? { verb: 'drag', x: v[0]!, y: v[1]!, toX: v[2]!, toY: v[3]!, raw } : no(outside)
    }
    case 'scroll': {
      const v = nums(rest, 4)
      if (!v) return no('scroll needs X Y DX DY')
      if (!inside(v[0]!, v[1]!)) return no(outside)
      if (!v[2] && !v[3]) return no('scroll needs a non-zero DX or DY')
      return { verb: 'scroll', x: v[0]!, y: v[1]!, dx: v[2]!, dy: v[3]!, raw }
    }
    case 'type': {
      const q = quoted(rest)
      if (!q || !q.text) return no('type needs the text in quotes')
      if (q.text.length > MAX_TYPE_CHARS) return no(`type is limited to ${MAX_TYPE_CHARS} characters`)
      return { verb: 'type', text: q.text, raw }
    }
    case 'press': {
      const keys = rest.replace(/["']/g, '').split('+').map((k) => k.trim().toLowerCase()).filter(Boolean)
      if (!keys.length || keys.length > 5 || !keys.every((k) => /^[a-z0-9_\-=.,/\\;'[\]`]{1,20}$/.test(k))) return no('press needs KEY or KEY+KEY, e.g. press ctrl+l')
      return { verb: 'press', keys, raw }
    }
    case 'hold': case 'release': {
      const words = rest.replace(/["']/g, '').toLowerCase().split(/\s+/).filter(Boolean)
      if (words[0] === 'mouse') {
        const b = words[1] ?? 'left'
        if (b !== 'left' && b !== 'right' && b !== 'middle') return no(`${verb} mouse takes left, right or middle`)
        return { verb: verb === 'hold' ? 'hold_mouse' : 'release_mouse', button: b, raw }
      }
      if (words.length !== 1 || !/^[a-z0-9_]{1,20}$/.test(words[0]!)) return no(`${verb} needs one key, or "mouse"`)
      return { verb, key: words[0]!, raw }
    }
    case 'wait': {
      const v = nums(rest.replace(/ms$/i, ''), 1)
      if (!v || v[0]! < 0) return no('wait needs milliseconds')
      return { verb: 'wait', ms: Math.min(v[0]!, MAX_WAIT_MS), raw }
    }
    case 'inspect': {
      const v = nums(rest, 4)
      if (!v) return no('inspect needs X Y W H')
      const [x, y, w, h] = v as [number, number, number, number]
      if (!inside(x, y) || w < 16 || h < 16 || x + w > o.width || y + h > o.height) return no(`inspect needs a region of at least 16x16 inside the ${o.width}x${o.height} screenshot`)
      return { verb: 'inspect', x, y, width: w, height: h, raw }
    }
    case 'say': case 'note': case 'done': {
      const q = quoted(rest, true)
      if (!q && verb !== 'done') return no(`${verb} needs the text in quotes`)
      return { verb, text: (q?.text ?? '').slice(0, MAX_SAY_CHARS), raw }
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
