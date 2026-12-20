import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

// SSH host discovery (T3's "searchable list discovered from SSH config and known_hosts"): concrete Host aliases from ~/.ssh/config (with Include) and plain host names from known_hosts. No wildcards, no hashed entries.

export interface SshHost { alias: string; hostName?: string; user?: string; port?: number; source: 'config' | 'known_hosts' }
export interface Target { host: string; user?: string; port?: number }

/** Words OpenSSH config lines split into: quotes group, `#` starts a comment at a word start. */
function words(s: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  for (let m; (m = re.exec(s));) { if (m[3]?.startsWith('#') && !m[1] && !m[2]) break; out.push(m[1] ?? m[2] ?? m[3]!) }
  return out
}
const pattern = (h: string) => /[*?!]/.test(h)

/** What may be handed to `ssh` as a destination: never an option (leading `-`), no spaces or shell characters. */
export const validHost = (h: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9._:@%-]{0,252}$/.test(h)
export const validUser = (u: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/.test(u)

export function parseSshConfig(text: string, include: (pat: string) => string[] = () => [], depth = 0): SshHost[] {
  const hosts: SshHost[] = []
  let cur: SshHost[] = []
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z]+)\s*=?\s*(.*)$/.exec(raw)
    if (!m) continue
    const key = m[1]!.toLowerCase(), args = words(m[2]!)
    if (key === 'host') {
      cur = args.filter((a) => !pattern(a) && validHost(a)).map((alias) => ({ alias, source: 'config' as const }))
      hosts.push(...cur)
    } else if (key === 'match') cur = []
    else if (key === 'include' && depth < 4) for (const f of args.flatMap(include)) hosts.push(...parseSshConfig(f, include, depth + 1))
    else if (key === 'hostname' && args[0]) for (const h of cur) h.hostName ??= args[0]
    else if (key === 'user' && args[0]) for (const h of cur) h.user ??= args[0]
    else if (key === 'port' && /^\d{1,5}$/.test(args[0] ?? '')) for (const h of cur) h.port ??= Number(args[0])
  }
  return hosts
}

/** `host1,[host2]:2222 ssh-ed25519 AAAA...`: plain names only (a hashed `|1|` entry names nothing; `@cert-authority` / `@revoked` lines are not hosts). */
export function parseKnownHosts(text: string): SshHost[] {
  const out: SshHost[] = []
  for (const line of text.split(/\r?\n/)) {
    const first = line.trim().split(/\s+/)[0]
    if (!first || first.startsWith('#') || first.startsWith('@') || first.startsWith('|')) continue
    for (const part of first.split(',')) {
      const m = /^\[([^\]]+)\]:(\d{1,5})$/.exec(part)
      const alias = m ? m[1]! : part
      if (pattern(alias) || !validHost(alias)) continue
      out.push({ alias, source: 'known_hosts', ...(m ? { port: Number(m[2]) } : {}) })
    }
  }
  return out
}

const tryRead = (f: string) => { try { return readFileSync(f, 'utf8') } catch { return undefined } }

/** Config entries first (they carry user and port), then known_hosts names not already listed; sorted by alias. */
export function discoverHosts(home = homedir()): SshHost[] {
  const sshDir = join(home, '.ssh')
  const include = (pat: string): string[] => {
    const p = pat.replace(/^~(?=\/|$)/, home)
    const abs = isAbsolute(p) ? p : resolve(sshDir, p)
    if (!/[*?]/.test(abs)) return [tryRead(abs) ?? ''].filter(Boolean)
    const re = new RegExp(`^${join(abs).split('/').pop()!.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
    try { return readdirSync(dirname(abs)).filter((n) => re.test(n)).sort().map((n) => tryRead(join(dirname(abs), n)) ?? '').filter(Boolean) } catch { return [] }
  }
  const seen = new Set<string>()
  const out: SshHost[] = []
  for (const h of [...parseSshConfig(tryRead(join(sshDir, 'config')) ?? '', include), ...parseKnownHosts(tryRead(join(sshDir, 'known_hosts')) ?? '')]) {
    if (seen.has(h.alias)) continue
    seen.add(h.alias); out.push(h)
  }
  return out.sort((a, b) => a.alias.localeCompare(b.alias))
}
