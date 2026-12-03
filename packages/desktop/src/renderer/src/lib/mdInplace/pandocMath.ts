// Single-dollar inline math with Pandoc's tex_math_dollars rules, as a micromark text construct. Stock micromark-extension-math pairs any two
// `$`, so "costs $5 or $10" became math and its paragraph was locked raw. It is registered next to remark-math (singleDollarTextMath: false), which
// keeps `$$` (flow and inline); this one rejects `$$`, so the two never compete. It emits the stock token names, so mdast-util-math builds the node.
//   open:  `$` followed by a non-space      close: `$` preceded by a non-space, not escaped, and not followed by a digit
interface Effects { enter(t: string): unknown; exit(t: string): unknown; consume(c: number | null): void }
type State = (c: number | null) => State | undefined
interface Ctx { events: [string, { type: string }][] }

const DOLLAR = 36, BACKSLASH = 92, SPACE = 32, TAB = 9
const eol = (c: number | null): boolean => c === -5 || c === -4 || c === -3 // CR, LF, CRLF
const blank = (c: number | null): boolean => c === null || c === SPACE || c === TAB || c === -2 || c === -1 || eol(c)
const digit = (c: number | null): boolean => c !== null && c >= 48 && c <= 57

function tokenize(this: Ctx, effects: Effects, ok: State, nok: State): State {
  let prev: number | null = DOLLAR
  let closing: { type: string } | null = null
  const start: State = (c) => { effects.enter('mathText'); effects.enter('mathTextSequence'); effects.consume(c); return afterOpen }
  const afterOpen: State = (c) => {
    if (c === DOLLAR || blank(c)) return nok(c) // `$$` belongs to the stock construct; `$ ` cannot open
    effects.exit('mathTextSequence')
    return between(c)
  }
  const between: State = (c) => {
    if (c === null) return nok(c)
    if (eol(c)) { effects.enter('lineEnding'); effects.consume(c); effects.exit('lineEnding'); prev = c; return between }
    if (c === DOLLAR && !blank(prev) && prev !== BACKSLASH) {
      closing = effects.enter('mathTextSequence') as { type: string }
      effects.consume(c)
      return afterClose
    }
    effects.enter('mathTextData')
    return data(c)
  }
  const data: State = (c) => {
    if (c === null || eol(c) || (c === DOLLAR && !blank(prev) && prev !== BACKSLASH)) { effects.exit('mathTextData'); return between(c) }
    effects.consume(c)
    prev = c
    return data
  }
  const afterClose: State = (c) => {
    if (!digit(c) && c !== DOLLAR) { effects.exit('mathTextSequence'); effects.exit('mathText'); return ok(c) }
    // A currency amount follows ("$5 and $10"): not a closer, so the `$` is plain content.
    closing!.type = 'mathTextData'
    prev = DOLLAR
    return data(c)
  }
  return start
}

export const pandocMathExt = {
  text: {
    [DOLLAR]: {
      name: 'pandocMathText',
      tokenize,
      // Not directly after another `$` (the second half of `$$`), unless that was an escaped `\$`.
      previous(this: Ctx, c: number | null): boolean { return c !== DOLLAR || this.events[this.events.length - 1]![1].type === 'characterEscape' },
    },
  },
}

/** unified plugin: remark-math without its single-dollar rule, plus this one. */
export function remarkPandocMath(this: { data(): object }): void {
  const d = this.data() as { micromarkExtensions?: unknown[] }
  ;(d.micromarkExtensions ??= []).push(pandocMathExt)
}
