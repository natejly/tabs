import { redactSecrets } from '@boathouse/protocol/redact'
import type { Ctx } from '../../ctx.js'

/**
 * Privacy filters, all run before any provider call. Own copy of the secret-path rules (the coding plugin's live in its own folder and may change shape);
 * filters.test.ts holds a parity test against them.
 */
export const SECRET = /(^|\/)\.env(\.(?!example|sample|template)[\w.-]+)?$|\.(pem|p12|pfx|key|keychain|keychain-db)$|(^|\/)(id_rsa|id_ed25519|id_ecdsa|\.netrc|\.npmrc|\.pgpass|credentials(\.json)?)$|\/\.(ssh|aws|gnupg|kube)\/|Library\/Keychains|(^|\/)server\.json\b|(^|\/)service-account[^/]*\.json$|(^|\/)secrets\.ya?ml$|\.pem\.[^/]*$|(^|\/)\.(boathouse|grokbot-clone)(\/|$)/
export const HOME_SECRET_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.config/gh', '.config/glab-cli', '.config/tea', '.netrc', 'Library/Keychains', '.password-store', '.boathouse', '.grokbot-clone',
  '.cursor', '.codex', '.claude', '.claude.json', '.config/opencode', '.local/share/opencode', '.gemini', '.t3',
  '.boathouse-signing', 'Library/Application Support/Boathouse', 'Library/Application Support/@grokbot', 'Library/Application Support/grokbot', 'Library/Application Support/Grok Bot',
  'Library/Application Support/Google', 'Library/Application Support/BraveSoftware', 'Library/Application Support/Arc', 'Library/Application Support/Firefox', 'Library/Cookies', 'Library/Safari', 'Library/Messages', 'Library/Mail',
  '.config/Tabs', '.config/Boathouse', '.config/boathouse-desktop', '.config/@boathouse', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.mozilla', '.local/share/keyrings', '.config/gcloud', '.vault-token', '.pki',
  '.zsh_history', '.bash_history', '.supabase', '.config/github-copilot', 'Library/Application Support/com.vercel.cli', '.cache/huggingface', '.terraform.d', '.npmrc', '.pypirc', '.git-credentials']

const NAME_SECRET = /(^|\/)\.env($|\.(?!(example|sample|template)$)[^/]*$)|\.env$|(^|\/)\.envrc$|\.(pem|p12|pfx|key|keychain|keychain-db)$|(^|\/)(id_rsa|id_ed25519|id_ecdsa|\.npmrc|\.pgpass|credentials(\.json)?|server\.json|secrets\.json|\.dev\.vars|\.git-credentials|\.pypirc)$|(^|\/)\.netrc(\.[^/]*)?$|\.tfvars(\.json)?$|(^|\/)service-account[^/]*\.json$|(^|\/)secrets\.ya?ml$|\.pem\.[^/]*$/
const DIR_SECRET = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.password-store', '.boathouse', '.grokbot-clone'])
const GH_DIR = /(^|\/)\.config\/(gh|glab-cli|tea)(\/|$)/
const fold = (n: string): string => n.normalize('NFKC').toUpperCase().toLowerCase()

/** Why a path is never sent (the coding plugin's `secretReason` rules), or undefined. */
export function secretReason(rel: string): string | undefined {
  const f = fold(rel)
  const segs = f.split('/').filter(Boolean)
  if (segs.includes('.git')) return 'git'
  if (segs.some((x) => DIR_SECRET.has(x)) || GH_DIR.test(f)) return 'dir'
  if (NAME_SECRET.test(f)) return 'name'
  return undefined
}

const HOME_SEGMENTS = HOME_SECRET_DIRS.map((d) => `/${fold(d)}/`)
/** True when a path is, or is under, a credential folder or file: the union of the coding plugin's SECRET, secretReason and home folder list. */
export function isSecretPath(p: string): boolean {
  // Normalise first: NFC, drop NUL and zero-width characters, trim every segment, so `.env ` or `.e​nv` cannot slip past the name rules.
  const norm = p.normalize('NFC').replace(/[\u0000​-‍⁠﻿]/g, '').replace(/\\/g, '/').split('/').map((s) => s.trim()).join('/')
  if (norm.split('/').some((s) => s.toLowerCase() === '.env')) return true
  if (SECRET.test(norm) || secretReason(norm) !== undefined) return true
  const f = `/${fold(norm).replace(/^\/+/, '')}/`
  return HOME_SEGMENTS.some((d) => f.includes(d))
}

export const MAX_GLOBS = 100
export const DEFAULT_NEVER_IN = ['.env*', '*.pem', '*.key', 'id_*', '*credentials*', 'secrets.*'].join('\n')

/** One glob (`*` and `?` only) as a case-insensitive whole-string regex. */
export function globToRegExp(glob: string): RegExp {
  const body = glob.split('').map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\/-]/g, '\\$&'))).join('')
  return new RegExp(`^${body}$`, 'i')
}
export function parseGlobs(text: string): RegExp[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, MAX_GLOBS).flatMap((g) => { try { return [globToRegExp(g)] } catch { return [] } })
}
/** The owner's `neverIn` globs against the base name and the whole path. */
export function matchesGlobs(path: string, globs: RegExp[]): boolean {
  const norm = path.replace(/\\/g, '/')
  const base = norm.slice(norm.lastIndexOf('/') + 1)
  return globs.some((g) => g.test(base) || g.test(norm))
}

export const TAIL = 120
/** A secret-shaped string in the last 120 characters before the caret. */
export const secretNearCaret = (prefix: string): boolean => { const tail = prefix.slice(-TAIL); return redactSecrets(tail) !== tail }

export type Dropped = 'secret-path' | 'owner-glob' | 'secret-text' | 'vault'
export interface Filtered { drop?: Dropped; prefix: string; suffix: string }

/**
 * Runs the filters in order: secret path, owner globs, secret-like text near the caret, vault. Older secrets are replaced by the hidden marker in what is sent.
 * No filter consults a model and none reads a request field that could switch it off.
 */
export function runFilters(ctx: Ctx, o: { prefix: string; suffix: string; path?: string; neverIn: string }): Filtered {
  const same = { prefix: o.prefix, suffix: o.suffix }
  if (o.path && isSecretPath(o.path)) return { drop: 'secret-path', ...same }
  if (o.path && matchesGlobs(o.path, parseGlobs(o.neverIn))) return { drop: 'owner-glob', ...same }
  if (secretNearCaret(o.prefix)) return { drop: 'secret-text', ...same }
  const scrub = (x: string): string => ctx.vault?.scrubAll?.(x) ?? x
  const tail = o.prefix.slice(-TAIL)
  // Vault first: the pattern pass can cut a saved value in two, and the vault then no longer finds the rest.
  const prefix = redactSecrets(scrub(o.prefix))
  const suffix = redactSecrets(scrub(o.suffix))
  if (scrub(tail) !== tail || !prefix.endsWith(tail)) return { drop: 'vault', ...same }
  return { prefix, suffix }
}
