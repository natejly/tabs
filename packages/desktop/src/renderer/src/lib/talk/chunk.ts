import { SPOKEN_CODE } from '@boathouse/protocol'

export interface ChunkerOpts {
  minChars?: number
  maxChars?: number
  /** Applied to each chunk (e.g. cleanForSpeech); chunks that become empty are dropped. */
  clean?: (s: string) => string
}

const FIRST_MIN = 12
const FIRST_CLAUSE_WORDS = 3 // the first chunk may end at a comma/semicolon once it has this many words
const FIRST_FORCE_WORDS = 8 // ...or be cut after this many words with no punctuation at all

/** End of the first speakable clause in `s` (index just past it), else -1. A trailing partial word is never cut. */
function clauseCut(s: string, force = true): number {
  const words = (t: string) => (t.match(/\S+/g) ?? []).length
  for (let i = 0; i < s.length; i++) {
    if (!/[,;:]/.test(s[i]!) || !/\s/.test(s[i + 1] ?? '')) continue
    if (words(s.slice(0, i)) >= FIRST_CLAUSE_WORDS) return i + 1
  }
  if (!force) return -1
  let n = 0
  for (const m of s.matchAll(/\S+\s/g)) { if (++n >= FIRST_FORCE_WORDS) return m.index! + m[0].length }
  return -1
}
const ABBREV = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e', 'a.m', 'p.m', 'inc', 'no'])

/** Index just past the first speakable boundary in `s` (`final`: end of input counts), else -1. */
function boundary(s: string, final: boolean): number {
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (c === '\n') return i + 1
    if (c !== '.' && c !== '!' && c !== '?') continue
    let j = i + 1
    while (j < s.length && /["')\]*_]/.test(s[j]!)) j++
    if (j >= s.length) { if (final) return j; return -1 }
    if (!/\s/.test(s[j]!)) { i = j - 1; continue } // 3.5, example.com, e.g.x
    if (c === '.') {
      const word = /(\S+)\.$/.exec(s.slice(0, i + 1))?.[1]?.toLowerCase().replace(/^[("'*_]+/, '') ?? ''
      if (ABBREV.has(word)) { i = j - 1; continue }
    }
    return j
  }
  return -1
}

function splitLong(s: string, max: number): string[] {
  const out: string[] = []
  while (s.length > max) {
    const head = s.slice(0, max)
    let cut = Math.max(head.lastIndexOf(','), head.lastIndexOf(';'), head.lastIndexOf(':'))
    if (cut < max / 2) cut = head.lastIndexOf(' ')
    if (cut < 1) cut = max - 1
    out.push(s.slice(0, cut + 1).trim()); s = s.slice(cut + 1).trim()
  }
  if (s) out.push(s)
  return out
}

/** Streaming sentence chunker for TTS. A fenced code block becomes one short spoken phrase. */
export function createSentenceChunker(o: ChunkerOpts = {}) {
  const min = o.minChars ?? 24, max = o.maxChars ?? 280
  let buf = '', inFence = false, acc = '', first = true

  const emit = (out: string[], text: string) => {
    const t = (o.clean ? o.clean(text) : text).trim()
    if (t) { out.push(t); first = false }
  }
  const flushAcc = (out: string[]) => {
    const a = acc.trim(); acc = ''
    if (a) for (const p of splitLong(a, max)) emit(out, p)
  }
  const addSentence = (out: string[], s: string) => {
    s = s.trim()
    if (!s) return
    if (acc && acc.length + 1 + s.length > max) flushAcc(out)
    acc = acc ? `${acc} ${s}` : s
    if (acc.length >= (first ? FIRST_MIN : min)) flushAcc(out)
  }
  function drain(out: string[], final: boolean) {
    for (;;) {
      if (inFence) {
        const k = buf.indexOf('```')
        if (k < 0) { buf = final ? '' : buf.slice(-2); return }
        buf = buf.slice(k + 3); inFence = false
        const nl = buf.indexOf('\n') // drop info string / rest of the closing fence line
        if (nl >= 0 && !buf.slice(0, nl).trim()) buf = buf.slice(nl + 1)
        continue
      }
      const k = buf.indexOf('```')
      const limit = k >= 0 ? k : buf.length
      let text = buf.slice(0, limit)
      let held = ''
      if (k < 0 && !final) { const m = /`{1,2}$/.exec(text); if (m) { held = m[0]; text = text.slice(0, -held.length) } }
      let rest = text
      for (let b; (b = boundary(rest, final && k < 0)) >= 0;) {
        const sent = rest.slice(0, b), c = first ? clauseCut(sent, false) : -1
        if (c > 0 && c < sent.length) { addSentence(out, sent.slice(0, c)); addSentence(out, sent.slice(c)) } else addSentence(out, sent)
        rest = rest.slice(b)
      }
      // The first words out: do not wait for a whole sentence.
      for (let c; first && !acc && (c = clauseCut(rest)) >= 0;) { addSentence(out, rest.slice(0, c)); rest = rest.slice(c) }
      if (k >= 0) {
        addSentence(out, rest); flushAcc(out)
        out.push(SPOKEN_CODE); first = false
        buf = buf.slice(k + 3); inFence = true
        continue
      }
      buf = rest + held
      if (final) { addSentence(out, buf); buf = ''; flushAcc(out) }
      return
    }
  }
  return {
    push(delta: string): string[] { const out: string[] = []; buf += delta; drain(out, false); return out },
    flush(): string[] { const out: string[] = []; drain(out, true); inFence = false; first = true; return out },
  }
}

export function chunkSentences(text: string, o?: ChunkerOpts): string[] {
  const c = createSentenceChunker(o)
  return [...c.push(text), ...c.flush()]
}
