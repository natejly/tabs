// Word accept: how much of a ghost one press of the word chord takes. A word plus the whitespace after it; CJK takes one segment at a time.
type Seg = { segment: string; isWordLike?: boolean }
type Segmenter = (s: string) => Iterable<Seg>

const defaultSegmenter = (): Segmenter | null => {
  try {
    const sg = new Intl.Segmenter(undefined, { granularity: 'word' })
    return (s) => sg.segment(s)
  } catch { return null }
}

const RUN = /^(?:\p{Script=Han}+|\p{Script=Hiragana}+|\p{Script=Katakana}+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+)/u

/** Leading whitespace, one word (or run of other characters), and the whitespace after it. */
export function firstWord(text: string, segmenter: Segmenter | null = defaultSegmenter()): string {
  const lead = /^\s*/.exec(text)![0]
  const rest = text.slice(lead.length)
  if (!rest) return text
  let word = ''
  if (segmenter) {
    for (const s of segmenter(rest)) { word = s.segment; break }
    // Punctuation comes one character at a time from the segmenter (take the whole run), and "foo.bar" is one segment (cut it at the dot): both as the fallback does.
    word = RUN.exec(/[\p{L}\p{N}]/u.test(word) ? word : rest)![0]
  } else word = RUN.exec(rest)![0]
  const after = /^\s*/.exec(rest.slice(word.length))![0]
  return lead + word + (after.includes('\n') ? after.slice(0, after.indexOf('\n')) : after)
}
