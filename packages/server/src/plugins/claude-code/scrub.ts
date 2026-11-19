/**
 * Extra scrubbing for text that leaves the machine as model input (the commit-message suggestion and the review guide), on top of redactSecrets: shapes it misses.
 * Deliberately blunt: a false hit costs a word of context, a miss leaks a secret.
 */
const HIDDEN = '[redacted]'
export function scrubExtra(text: string): string {
  return text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@'"`]+:[^\s/@'"`]+@/gi, `$1${HIDDEN}@`) // postgres://user:pass@host, amqp://, redis://
    .replace(/(["'`])(?=[A-Za-z0-9+/=_-]{32,}\1)(?=[^'"`]*\d)(?=[^'"`]*[a-z])(?=[^'"`]*[A-Z])[A-Za-z0-9+/=_-]+\1/g, `$1${HIDDEN}$1`) // a long mixed-case quoted token: an API key or AWS secret under a neutral name
    .replace(/(?<![A-Za-z0-9/+=_-])(?=[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=_-]))(?=\S*\d)(?=\S*[a-z])(?=\S*[A-Z])[A-Za-z0-9/+=]{40}/g, HIDDEN) // an AWS secret access key (exactly 40 base64 characters), quoted or not
    .replace(/\b((?:pass(?:word|wd)|secret|token|api[ _-]?key)\s+(?:is|was)\s*:?\s*)[^\s"'`]{6,}/gi, `$1${HIDDEN}`) // "the prod password is hunter2"
}
