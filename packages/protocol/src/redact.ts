// Pure (no node imports): shared by server, renderer and tests. Browser extension keeps a plain-JS copy (clients/browser-extension/redact.js), parity-tested via redact.fixtures.json.
export const HIDDEN = '[secret hidden]'
export const HIDDEN_ID = '[request id hidden]'
// Exact secret values this process holds (provider keys, env secrets); hidden wherever they appear. Longest first: one can be part of another, and hiding the short one first would leave the rest of the long one to read.
const KNOWN = new Set<string>()
/** What a form, an export or a script writes for "no value". */
const NOTHING = /^(?:null|undefined|none|n\/a|true|false)$/i
/** Signs that code and prose put side by side ("({})", "});", "<!--"). */
const COMMON_SIGNS = /[()[\]{}<>'"`;,.=]/
/**
 * Whether hiding `v` leaves ordinary text alone. Every value, and every encoded form of it, must pass before anything looks for it.
 * The limit is 3 characters: a card's security code is the shortest real secret there is, and one or two ("a", "ok", "{}", "[]") are in every text.
 * Longer ones fail too when they say "no value", or are only spaces or signs that text is full of ("===", an indent, a masked "********"). A password of signs alone ("!@#$%") passes with 4 characters and 3 different ones, below 6 characters only without a common sign.
 */
export function canHide(v: string): boolean {
  const s = v.trim()
  if (s.length < 3 || NOTHING.test(s)) return false
  return /[\p{L}\p{N}]/u.test(s) || (s.length >= 4 && new Set(s).size >= 3 && (s.length >= 6 || !COMMON_SIGNS.test(s)))
}
/** The rule is here and not at the callers: a value stays hidden in every chat and log until a restart, and one caller without the check undoes all the others. */
export function rememberSecret(v: string | undefined | null): void {
  if (typeof v !== 'string' || v.length < 8 || KNOWN.has(v) || !canHide(v)) return // shorter values would cause false hits
  const all = [...KNOWN, v].sort((a, b) => b.length - a.length)
  KNOWN.clear()
  for (const x of all) KNOWN.add(x)
}
export const knownSecrets = (): ReadonlySet<string> => KNOWN

// Whole-match secrets.
export const WHOLE = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g,
  /(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /xox[abprse]-[A-Za-z0-9-]{10,}/g,
  /xapp-[A-Za-z0-9-]{10,}/g,
  /npm_[A-Za-z0-9]{30,}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /fw_[A-Za-z0-9]{20,}/g, // Fireworks
  /GOCSPX-[A-Za-z0-9_-]{20,}/g, // Google OAuth client secret
  /gsk_[A-Za-z0-9]{20,}/g, // Groq
  /xai-[A-Za-z0-9]{20,}/g, // xAI
  /fc-[A-Za-z0-9]{20,}/g, // Firecrawl
]

/** Known secret values and secret shapes hidden. Leaves paths and ids alone (transcript use). */
/** `scheme://user:pass@host` of any scheme (https, postgres, redis, mongodb+srv, jdbc:mysql, ...). Same shape as the https-only rule it replaced (unbounded user and password, so a long username or a JWT password is covered); the scheme is bounded, so a hostile line costs little. Mirrored in clients/browser-extension/redact.js and ios BoathouseKit Redact.swift (redact.fixtures.json holds the shared cases). */
export const URL_CREDS = /\b([a-z][a-z0-9+.-]{0,19}:\/\/)[^\s/:@]+:[^\s/@]+@/gi
export function redactSecrets(text: string): string {
  let out = text
  for (const v of KNOWN) out = out.split(v).join(HIDDEN)
  for (const re of WHOLE) out = out.replace(re, HIDDEN)
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/g, `$1${HIDDEN}`)
  out = out.replace(URL_CREDS, `$1${HIDDEN}@`)
  out = out.replace(/([?&](?:key|k|token|access_token|api_key|apikey|sig|signature|code|client_secret)=)[^&\s"'#]{6,}/gi, `$1${HIDDEN}`)
  out = out.replace(/\b((?:aws_)?secret_access_key["']?\s*[:=]\s*["']?)[A-Za-z0-9/+=]{40}/gi, `$1${HIDDEN}`)
  return out.replace(/\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?)(?!\d+(?:\s|$))[^\s"']{8,}/gi, `$1${HIDDEN}`)
}

/** Central sink scrub for logs, errors, crash reports, notifications, API errors, exports: secrets, home paths, request ids. */
export function redact(text: string): string {
  return redactSecrets(text)
    .replace(/(?<![A-Za-z0-9_.-])\/(?:Users|home)\/(?!Shared(?:[/\s"']|$))[^/\s"']+/g, '~')
    .replace(/(?:x-)?request[-_ ]?id["']?\s*[:=]\s*["']?[^\s"',;]+/gi, HIDDEN_ID)
    .replace(/\breq_[A-Za-z0-9]{8,}/g, HIDDEN_ID)
}

/** `fn` over every string in a JSON-ish value (depth-capped); Errors become {name, message, stack}. */
export function redactDeep<T>(v: T, fn: (s: string) => string = redact, depth = 0): T {
  if (typeof v === 'string') return fn(v) as T
  if (depth > 8 || !v || typeof v !== 'object') return v
  if (v instanceof Error) return { name: v.name, message: fn(v.message), stack: v.stack && fn(v.stack) } as T
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, fn, depth + 1)) as T
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x, fn, depth + 1)])) as T
}
