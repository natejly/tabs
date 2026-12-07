/**
 * Extra scrubbing for text that leaves the machine as model input (the commit-message suggestion and the review guide), on top of redactSecrets: shapes it misses.
 * Deliberately blunt: a false hit costs a word of context, a miss leaks a secret.
 */
import { URL_CREDS } from '@boathouse/protocol/redact'

const HIDDEN = '[redacted]'
export const LINE_CAP = 1000
/** Bounds the work any regex can do: lines over `line` characters become a marker (a secret on such a line goes with it), and the text is cut at a line boundary once it passes `cap`. */
export function limitLines(text: string, cap: number, line = LINE_CAP): string {
  let out = ''
  for (const l of text.split('\n')) {
    const x = l.length > line ? '[long line omitted]' : l
    if (out.length + x.length + 1 > cap) { out += '[cut]'; return out }
    out += `${x}\n`
  }
  return out.slice(0, -1)
}
/** A filesystem path, not a secret: rooted ("/", "~/") with a folder below its first segment. An AWS secret that merely contains "/" does not start with one. */
const isPathy = (t: string): boolean => /^(?:~|\.{1,2})?\/[^/]+\/./.test(t)
// Every quantifier is bounded, so a hostile line costs a few passes, never a quadratic one (and callers also cap the line length with limitLines).
export function scrubExtra(text: string): string {
  return text
    .replace(URL_CREDS, `$1${HIDDEN}@`) // postgres://user:pass@host, amqp://, redis://
    .replace(/(["'`])(?=[A-Za-z0-9+/=_-]{32,128}\1)(?=[^'"`]{0,127}\d)(?=[^'"`]{0,127}[a-z])(?=[^'"`]{0,127}[A-Z])([A-Za-z0-9+/=_-]{32,128})\1/g, (m, q: string, tok: string) => (isPathy(tok) ? m : `${q}${HIDDEN}${q}`)) // a long mixed-case quoted token: an API key or AWS secret under a neutral name (a quoted path is not one)
    .replace(/(?<![A-Za-z0-9/+=_-])(?=[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=_-]))(?=[A-Za-z0-9/+=]{0,39}\d)(?=[A-Za-z0-9/+=]{0,39}[a-z])(?=[A-Za-z0-9/+=]{0,39}[A-Z])[A-Za-z0-9/+=]{40}/g, (m) => (isPathy(m) ? m : HIDDEN)) // an AWS secret access key (exactly 40 base64 characters), quoted or not
    .replace(/\b((?:pass(?:word|wd)|secret|token|api[ _-]?key)\s{1,5}(?:is|was)\s{0,5}:?\s{0,5})[^\s"'`]{6,200}/gi, `$1${HIDDEN}`) // "the prod password is hunter2"
}
