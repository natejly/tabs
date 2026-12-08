/** The sentinel a Bot replies with when it has nothing to tell the owner. It must never reach a user. */
const TOKEN = 'NO_REPLY'
const WRAP = '*_`"\'“”‘’'
const TAIL = '.!?,;:'

/** Upper-cased text with surrounding markdown/quotes and trailing punctuation removed. */
function core(text: string): string {
  let s = text.trim()
  for (;;) {
    const t = s.replace(new RegExp(`^[${WRAP}\\s]+`), '').replace(new RegExp(`[${WRAP}${TAIL}\\s]+$`), '')
    if (t === s) break
    s = t
  }
  return s.toUpperCase()
}

/** The whole text is just NO_REPLY (case, markdown and trailing punctuation ignored). */
export const isNoReply = (text: string): boolean => core(text) === TOKEN

const TRAILING = new RegExp(`(^|\\s)[${WRAP}]*${TOKEN}[${WRAP}${TAIL}]*\\s*$`, 'i')

/** Drop a trailing NO_REPLY token; '' when nothing else is left. */
export function stripNoReply(text: string): string {
  if (isNoReply(text)) return ''
  return text.replace(TRAILING, '').trimEnd()
}

/** Streaming: the part of `buffer` safe to show now. '' while it could still turn out to be NO_REPLY. */
export function noReplyHoldback(buffer: string): string {
  const c = core(buffer)
  if (c === '' || TOKEN.startsWith(c)) return ''
  const s = stripNoReply(buffer)
  // A half-typed token after real text ("... NO_RE"): hold it back too. Three letters minimum so "No"/"Now" never flicker.
  const m = /(^|\s)[*_`"'“‘]*([A-Za-z_]{3,})$/.exec(s)
  if (m && TOKEN.startsWith(m[2]!.toUpperCase())) return s.slice(0, m.index).trimEnd()
  return s
}
