const HIDDEN = '[secret hidden]'
// Exact secret values this server holds (provider keys, env secrets); hidden wherever they appear.
const KNOWN = new Set<string>()
export function rememberSecret(v: string | undefined | null): void {
  if (typeof v === 'string' && v.length >= 8) KNOWN.add(v) // shorter values would cause false hits
}
export function rememberEnvSecrets(env: NodeJS.ProcessEnv = process.env): void {
  for (const [k, v] of Object.entries(env)) if (/KEY|TOKEN|SECRET|PASSWORD/i.test(k)) rememberSecret(v)
}
// Whole-match secrets.
const WHOLE = [
  /sk-[A-Za-z0-9_-]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /fw_[A-Za-z0-9]{20,}/g, // Fireworks
  /GOCSPX-[A-Za-z0-9_-]{20,}/g, // Google OAuth client secret
  /gsk_[A-Za-z0-9]{20,}/g, // Groq
  /xai-[A-Za-z0-9]{20,}/g, // xAI
  /fc-[A-Za-z0-9]{20,}/g, // Firecrawl
]
/** What the owner's chat shows: known secret shapes hidden. The model's history keeps the original. */
export function redactSecrets(text: string): string {
  let out = text
  for (const v of KNOWN) out = out.split(v).join(HIDDEN)
  for (const re of WHOLE) out = out.replace(re, HIDDEN)
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/g, `$1${HIDDEN}`)
  return out.replace(/\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?)(?!\d+(?:\s|$))[^\s"']{8,}/gi, `$1${HIDDEN}`)
}
