import crypto from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'

// Same test detection as computer/setup.ts (not imported: that module pulls in the image builder).
const underTest = (): boolean => !!process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))

const SERVICE = 'boathouse.vault'
const sh = (cmd: string, args: string[], timeout: number, env?: Record<string, string>): Promise<string> =>
  new Promise((ok, no) => execFile(cmd, args, { timeout, encoding: 'utf8', ...(env ? { env: { ...process.env, ...env } } : {}) }, (e, out) => (e ? no(e) : ok(out))))

/** How one `op read` signs in: the desktop session (optionally one account), or credentials in the child's environment only. */
export interface OpOptions { account?: string; env?: Record<string, string> }

/** Test seam: the `security` and `op` CLIs. Real calls only on macOS outside tests. */
export const deps = {
  enabled: (): boolean => process.platform === 'darwin' && !underTest(),
  /** Runs `security`; throws with `status` set on a non-zero exit (44 = item not found). */
  sec: (args: string[]): string => execFileSync('security', args, { timeout: 5_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
  op: async (ref: string, o: OpOptions = {}): Promise<string> => (await sh('op', ['read', '--no-newline', ...(o.account ? ['--account', o.account] : []), ref], o.env || o.account ? 45_000 : 15_000, o.env)),
  opInstalled: (): Promise<boolean> => sh('op', ['--version'], 3_000).then(() => true, () => false),
}

const keys = new Map<string, { k: Buffer | null; at: number }>()
export const resetKeys = (): void => keys.clear()

/**
 * The vault data key from the login Keychain (created on first use), or undefined when unavailable (not macOS, tests, locked or denied).
 * Only "item not found" creates a key: any other failure must not overwrite an existing one. Never logged.
 * ponytail: `add-generic-password -w` puts the key in argv for a moment; the security CLI has no stdin form. A native binding would avoid it.
 */
export function vaultKey(ctx: Ctx): Buffer | undefined {
  if (!deps.enabled()) return undefined
  const root = ctx.cfg.dataRoot
  const hit = keys.get(root)
  if (hit && (hit.k || Date.now() - hit.at < 30_000)) return hit.k ?? undefined
  const acct = crypto.createHash('sha256').update(root).digest('hex').slice(0, 16)
  let k: Buffer | null = null
  try {
    const b = Buffer.from(deps.sec(['find-generic-password', '-s', SERVICE, '-a', acct, '-w']).trim(), 'base64')
    if (b.length === 32) k = b
  } catch (e) {
    if ((e as { status?: number }).status === 44) {
      try {
        const n = crypto.randomBytes(32)
        deps.sec(['add-generic-password', '-s', SERVICE, '-a', acct, '-w', n.toString('base64'), '-U'])
        k = n
      } catch { /* keychain refused: fall back to the file key */ }
    }
  }
  keys.set(root, { k, at: Date.now() })
  return k ?? undefined
}

/** `k1:` (Keychain key) when there is one, else the legacy `v1:` file key, so a new seal can always be opened. */
export function sealV(ctx: Ctx, plain: string): string {
  const k = vaultKey(ctx)
  if (!k) return seal(ctx.cfg.dataRoot, plain)
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', k, iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return `k1:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}`
}

export function openV(ctx: Ctx, sealed: string): string {
  if (!sealed.startsWith('k1:')) return open(ctx.cfg.dataRoot, sealed)
  const k = vaultKey(ctx)
  if (!k) throw new Error('The vault key is in the Keychain, which is not available right now')
  const b = Buffer.from(sealed.slice(3), 'base64')
  if (b.length < 28) throw new Error('not a sealed secret')
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}
