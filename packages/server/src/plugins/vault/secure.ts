import crypto from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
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
  /** Runs `security`; throws with `status` set on a non-zero exit (44 = item not found). `input` goes in on stdin. */
  sec: (args: string[], input?: string): string => execFileSync('security', args, { timeout: 5_000, encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'] }),
  op: async (ref: string, o: OpOptions = {}): Promise<string> => (await sh('op', ['read', '--no-newline', ...(o.account ? ['--account', o.account] : []), ref], o.env || o.account ? 45_000 : 15_000, o.env)),
  opInstalled: (): Promise<boolean> => sh('op', ['--version'], 3_000).then(() => true, () => false),
}

const keys = new Map<string, { k: Buffer | null; at: number }>()
export const resetKeys = (): void => keys.clear()

/** Names the folder's Keychain item when that is not the one made from its path. Written on restore, so the restored folder can be moved or renamed. A name, not a secret. */
const NAME_FILE = 'vault-key.id'
const pathName = (root: string): string => crypto.createHash('sha256').update(root).digest('hex').slice(0, 16)
function itemName(root: string): string {
  let n = ''
  try { n = fs.readFileSync(path.join(root, NAME_FILE), 'utf8').trim() } catch { /* the usual case: none */ }
  return /^[0-9a-f]{16}$/.test(n) ? n : pathName(root)
}

/** Undefined only for "item not found". Locked, denied or damaged throws, so the caller never adds a key where there may be one. */
function readItem(name: string): Buffer | undefined {
  let out: string
  try { out = deps.sec(['find-generic-password', '-s', SERVICE, '-a', name, '-w']) } catch (e) {
    if ((e as { status?: number }).status === 44) return undefined
    throw new Error('The Keychain could not be read')
  }
  const b = Buffer.from(out.trim(), 'base64')
  if (b.length !== 32) throw new Error('The vault key in the Keychain is damaged')
  return b
}
/** Adds an item that is not there yet and returns what is there afterwards. The command goes in on stdin, so the key is never in argv (`ps`). No `-U`: an item that is already there stays. */
function addItem(name: string, key: Buffer): Buffer | undefined {
  try { deps.sec(['-i'], `add-generic-password -s '${SERVICE}' -a '${name}' -w '${key.toString('base64')}'\n`) } catch { /* `security -i` can also fail with exit 0: reading it back tells */ }
  return readItem(name)
}

/** The key this folder's `k1:` values are sealed with, for a backup; undefined when there is none (nothing is created). Throws when there may be one but the Keychain will not say. */
export function savedKey(ctx: Ctx): Buffer | undefined {
  if (!deps.enabled()) return undefined
  return keys.get(ctx.cfg.dataRoot)?.k ?? readItem(itemName(ctx.cfg.dataRoot))
}

/** Keeps `key` in this Mac's Keychain for a restored folder: under the folder's own name, or a new one when another key already has that name. Throws when the Keychain does not take it. */
export function keepKey(root: string, key: Buffer): void {
  for (const name of [pathName(root), crypto.randomBytes(8).toString('hex')]) {
    if (!(readItem(name) ?? addItem(name, key))?.equals(key)) continue
    fs.writeFileSync(path.join(root, NAME_FILE), name, { mode: 0o600 })
    keys.delete(root)
    return
  }
  throw new Error('The Keychain did not keep the vault key')
}

/**
 * The vault data key from the login Keychain (created on first use), or undefined when unavailable (not macOS, tests, locked or denied).
 * Only "item not found" creates a key: any other failure must not overwrite an existing one. Never logged.
 */
export function vaultKey(ctx: Ctx): Buffer | undefined {
  if (!deps.enabled()) return undefined
  const root = ctx.cfg.dataRoot
  const hit = keys.get(root)
  if (hit && (hit.k || Date.now() - hit.at < 30_000)) return hit.k ?? undefined
  const name = itemName(root)
  let k: Buffer | null = null
  try { k = readItem(name) ?? addItem(name, crypto.randomBytes(32)) ?? null } catch { /* the Keychain refused: fall back to the file key */ }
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
  return openWith(k, sealed)
}
/** Opens a `k1:` value; throws when `k` is not the key it was sealed with. */
export function openWith(k: Buffer, sealed: string): string {
  const b = Buffer.from(sealed.slice(3), 'base64')
  if (b.length < 28) throw new Error('not a sealed secret')
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}
