import { SECRET_ENV_NAME } from '@boathouse/protocol'
import { HIDDEN, knownSecrets, redactSecrets as shapesRedacted, rememberSecret } from '@boathouse/protocol/redact'

export { redact, redactDeep, rememberSecret } from '@boathouse/protocol/redact'

const KNOWN = knownSecrets()
export function rememberEnvSecrets(env: NodeJS.ProcessEnv = process.env): void {
  for (const [k, v] of Object.entries(env)) if (SECRET_ENV_NAME.test(k)) rememberSecret(v)
}

// Citation markers emitted by OpenAI/GPT web search tool outputs.
// Delimited form: U+E200 (open) … U+E202 (sep) … U+E201 (close).
const CITE_DELIMITED = /[^]*/g
// Visible remnants when delimiters are absent, e.g. citeturn0search1, filecite:ref, navlist, image_group.
const CITE_VISIBLE = /\bciteturn\d+\w*|\bfilecite\S*|\bnavlist\w*|\bentity:\S+|\bimage_group\w*/g

/** What the owner's chat shows: citation markers dropped, known secrets and shapes hidden. The model's history keeps the original. */
export const redactSecrets = (text: string): string => shapesRedacted(text.replace(CITE_DELIMITED, '').replace(CITE_VISIBLE, ''))

/** Redact first, then cut the redacted string: an unfinished secret is unmatched and sits at the very end, so the cut hides it. `window`: a sliding tail, so also drop the leading partial word and any key body whose BEGIN scrolled out. */
function safeSlice(text: string, window = false): string {
  const out = redactSecrets(text)
  let cut = out.split(HIDDEN).join('#'.repeat(HIDDEN.length)).search(/\S*$/) // no secret shape contains whitespace; the placeholder (which does) stays whole
  const pem = out.lastIndexOf('-----BEGIN') // a closed block is already hidden, so any BEGIN left is unclosed
  if (pem >= 0) cut = Math.min(cut, pem)
  for (const s of KNOWN) // known secrets may hold spaces; the 4-char floor keeps one common letter from stalling the stream
    for (let k = Math.min(s.length, out.length); k >= 4; k--) if (out.endsWith(s.slice(0, k))) { cut = Math.min(cut, out.length - k); break }
  // Hold back a partial citation marker (U+E200 opened but U+E201 not yet received)
  const partialCite = out.lastIndexOf('')
  if (partialCite >= 0 && out.indexOf('', partialCite) < 0) cut = Math.min(cut, partialCite)
  let from = 0
  if (window) {
    from = out.search(/\s|$/)
    const end = /-----END [A-Z ]*PRIVATE KEY-----/.exec(out)
    if (end && !out.slice(0, end.index).includes('-----BEGIN')) from = end.index + end[0].length
  }
  return out.slice(Math.min(from, cut), cut)
}
export const redactStreaming = (text: string): string => safeSlice(text)
/** Like redactStreaming for a sliding window (last N chars of output). */
export const redactWindow = (text: string): string => safeSlice(text, true)

/** redactSecrets over every string in a JSON-ish value (depth-capped). */
export function redactValue<T>(v: T, depth = 0): T {
  if (typeof v === 'string') return redactSecrets(v) as T
  if (depth > 8 || !v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => redactValue(x, depth + 1)) as T
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactValue(x, depth + 1)])) as T
}
