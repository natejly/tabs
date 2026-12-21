/** Provider API-key shapes recognised in a paste (one per line, bare or `NAME=value`). */
const KEY = /^(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-or-v1-[A-Za-z0-9]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|AIza[A-Za-z0-9_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|gsk_[A-Za-z0-9]{40,}|fw_[A-Za-z0-9]{20,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,}|glpat-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{30,}|ya29\.[A-Za-z0-9_-]{20,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|shp(?:at|ss|ca|pa)_[a-f0-9]{32}|dop_v1_[a-f0-9]{40,}|pypi-[A-Za-z0-9_-]{40,}|r8_[A-Za-z0-9]{30,}|xai-[A-Za-z0-9]{40,}|pplx-[A-Za-z0-9]{30,}|tvly-[A-Za-z0-9-]{20,}|lin_api_[A-Za-z0-9]{30,}|ghs_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})$/
/** A NAME=value line is a secret by its name (`STRIPE_SECRET_KEY`, `DB_PASSWORD`, `*_TOKEN`) whatever the value looks like, unless the value is a placeholder, a reference or a plain word. */
const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)$/i
const PLACEHOLDER = /^(?:[$%<{(]|\$\{|x{3,}|\*+$|\.+$|your[-_]|change[-_]?me|example|placeholder|none$|null$|true$|false$|undefined$)/i
/** Shannon entropy in bits per character. */
const entropy = (v: string): number => { const n = new Map<string, number>(); for (const c of v) n.set(c, (n.get(c) ?? 0) + 1); let h = 0; for (const k of n.values()) h -= (k / v.length) * Math.log2(k / v.length); return h }
/**
 * A long random-looking token with no known prefix: 32+ characters of one word, mixed upper, lower and digits, high entropy. Hex (hashes, commit ids), UUIDs, paths, URLs and identifiers fall below one of these.
 * ponytail: a heuristic with a known ceiling (a short or low-entropy secret passes); the NAME=value rule and the prefix list cover the common cases.
 */
export const looksRandom = (v: string): boolean => v.length >= 32 && v.length <= 512 && /^[A-Za-z0-9_+=-]+$/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v) && !/^[0-9a-f]+$/i.test(v) && entropy(v) >= 4.3
const isSecret = (value: string, name?: string): boolean =>
  KEY.test(value) || looksRandom(value) || (!!name && SECRET_NAME.test(name) && value.length >= 8 && !PLACEHOLDER.test(value) && !/^[a-z]+$/.test(value))
const ASSIGN = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*["']?([^\s"']+)["']?\s*$/

export interface FoundSecret { value: string; name: string }

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)

function nameFor(value: string, given?: string): string {
  if (given) return slug(given)
  if (value.startsWith('sk-ant-')) return 'anthropic_key'
  if (value.startsWith('sk-or-')) return 'openrouter_key'
  if (value.startsWith('sk-')) return 'openai_key'
  if (/^(gh[pousr]_|github_pat_)/.test(value)) return 'github_token'
  if (value.startsWith('AIza')) return 'google_key'
  if (value.startsWith('xox')) return 'slack_token'
  if (/^[sr]k_(live|test)_/.test(value)) return 'stripe_key'
  if (value.startsWith('npm_')) return 'npm_token'
  if (value.startsWith('glpat-')) return 'gitlab_token'
  if (value.startsWith('hf_')) return 'huggingface_token'
  if (/^(AKIA|ASIA)/.test(value)) return 'aws_key'
  return 'api_key'
}

/** The secret-shaped lines of a paste, or [] when the paste is not made only of keys and blank lines. `VITE_*` names are public by convention and skipped. */
export function detectSecrets(text: string): FoundSecret[] {
  const out: FoundSecret[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = ASSIGN.exec(line)
    const value = m ? m[2]! : line
    if (!isSecret(value, m?.[1]) || /^VITE_/i.test(m?.[1] ?? '')) return []
    out.push({ value, name: nameFor(value, m?.[1]) })
  }
  return out
}

/** Make names unique against `taken` (existing vault names and earlier chips). */
export function uniqueName(name: string, taken: Set<string>): string {
  let n = name || 'api_key', i = 2
  while (taken.has(n)) n = `${(name || 'api_key').slice(0, 36)}_${i++}`
  return n
}

/** Key-shaped words anywhere in a typed or edited message (a paste is caught earlier, as chips). */
export function typedKeys(text: string): string[] {
  return text.split(/[\s"'`=,;()<>]+/).filter((w) => KEY.test(w) || looksRandom(w))
}

const PASTED_KEY = 'tabs:pasted-key'
/** A single pasted key goes to an open secret-request card instead of the composer. True when a card took it. */
export function offerPastedKey(value: string): boolean {
  const detail = { value, taken: false }
  window.dispatchEvent(new CustomEvent(PASTED_KEY, { detail }))
  return detail.taken
}
/** The open secret-request card listens here; `take` returns true when it kept the key. */
export function onPastedKey(take: (value: string) => boolean): () => void {
  const h = (e: Event) => { const d = (e as CustomEvent<{ value: string; taken: boolean }>).detail; if (!d.taken && take(d.value)) d.taken = true }
  window.addEventListener(PASTED_KEY, h)
  return () => window.removeEventListener(PASTED_KEY, h)
}

/** True when `next` replaced `prev` with one key-shaped value in one step (a paste, not typing). */
export const looksPastedKey = (prev: string, next: string): boolean => next.length - prev.length > 8 && detectSecrets(next).length === 1
