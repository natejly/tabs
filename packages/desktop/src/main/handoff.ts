import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Backend, LocalExecDaemonState } from '@tabs/protocol'
import { otherAddresses, servable } from './backends'
import { verifyDevice } from './connection'
// One daemon per computer. When a standalone (headless service) daemon already owns this data root, the app spawns none: it writes its remote
// backends into <dataRoot>/daemon-servers.json (marked source:'desktop') and that daemon serves them. Pure file logic, no electron, so it is testable.

/** `also`: the server's other addresses; the daemon gives the token to one of them only once it proved itself. `was`: those the owner took off it, only to find what runs here for it. `id`: this app's own entry for it. `machineId`: which computer it is on. An older daemon ignores all four. */
export interface HandoffEntry { url: string; deviceToken: string; label?: string; source?: 'desktop'; id?: string; also?: string[]; was?: string[]; machineId?: string }
const isEntry = (e: unknown): e is HandoffEntry => typeof (e as HandoffEntry | null)?.url === 'string' && typeof (e as HandoffEntry).deviceToken === 'string'
const norm = (u: string): string => { try { const x = new URL(u); return x.origin + x.pathname.replace(/\/+$/, '') } catch { return u } }
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }

/** The live standalone daemon that owns this data root, if any (not `ownPid`, i.e. never the daemon this app started). */
export function standaloneOwner(root: string, ownPid?: number, isAlive: (pid: number) => boolean = alive): LocalExecDaemonState | null {
  let d: LocalExecDaemonState
  try { d = JSON.parse(readFileSync(join(root, 'local-exec-daemon.json'), 'utf8')) } catch { return null }
  return d?.standalone && d.pid !== ownPid && isAlive(d.pid) ? d : null
}

/** The local server is already served by the standalone daemon; every remote backend the owner lets run things here goes in with this app's own device token for it. */
export const desktopEntries = (backends: readonly Backend[]): HandoffEntry[] =>
  servable(backends).filter((b) => b.kind === 'remote' && b.token).map((b) => ({ url: b.url.replace(/\/+$/, ''), deviceToken: b.token, label: b.name, source: 'desktop' as const, id: b.id, ...otherAddresses(b, backends), ...(b.machineId ? { machineId: b.machineId } : {}) }))

/** Keeps everything the owner put there (an element this does not know may hold a token), replaces all desktop-sourced ones (so a removed backend disappears). A hand-joined entry with this app's own token stands for both and learns the server's other addresses. One with another token stays beside this app's: a server takes one pairing per computer, so only one of the two still works, and the daemon asks the server which. Which computer a pairing is with stays as the file has it: it was asked first (daemon servers.ts learnMachine). */
export function mergeEntries(existing: unknown, mine: readonly HandoffEntry[]): unknown[] {
  const all = Array.isArray(existing) ? (existing as unknown[]) : [], theirs = all.filter((e) => (e as HandoffEntry | null)?.source !== 'desktop')
  const on = (x: HandoffEntry): { machineId?: string } => { const id = all.find((e): e is HandoffEntry => isEntry(e) && e.deviceToken === x.deviceToken && !!e.machineId)?.machineId ?? x.machineId; return id ? { machineId: id } : {} }
  return [...theirs.map((e) => {
    if (!isEntry(e)) return e
    const { also: _also, was: _was, ...rest } = e, m = mine.find((x) => x.deviceToken === e.deviceToken), not = (urls: readonly string[]) => urls.filter((u) => norm(u) !== norm(e.url))
    const also = m ? not([m.url, ...(m.also ?? [])]) : [], was = not(m?.was ?? [])
    return { ...rest, ...on({ ...e, ...m }), ...(also.length ? { also } : {}), ...(was.length ? { was } : {}) }
  }), ...mine.filter((x) => !theirs.some((e) => isEntry(e) && e.deviceToken === x.deviceToken)).map((x) => ({ ...x, ...on(x) }))]
}

/** Atomic 0600 write, only when the list changed (the daemon polls the file). Returns whether it wrote. */
export function writeHandoff(root: string, mine: readonly HandoffEntry[]): boolean {
  return rewrite(root, (raw) => mergeEntries(raw, mine))
}
function rewrite(root: string, change: (raw: unknown[]) => unknown[]): boolean {
  const f = join(root, 'daemon-servers.json')
  let raw: unknown = [], before = ''
  try { before = readFileSync(f, 'utf8'); raw = JSON.parse(before) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${f} cannot be read, so it was left as it is: ${(e as Error).message}`) } // it may hold servers joined in the terminal
  if (!Array.isArray(raw)) throw new Error(`${f} is not a list, so it was left as it is`)
  const text = JSON.stringify(change(raw as unknown[]), null, 2)
  if (text === before) return false
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, text, { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, f)
  return true
}

/** A code was just redeemed for a server: it takes one pairing per computer, so another token joined by hand for it is dead, whether at this address or at one where the server proves it gave the new token. `was`: the token it replaced; one joined by hand with that goes on with the new one. */
export async function dropDeadJoin(root: string, url: string, token: string, f: typeof fetch = fetch, was?: string): Promise<void> {
  try {
    const file = join(root, 'daemon-servers.json')
    if (!existsSync(file)) return
    if (was) rewrite(root, (raw) => raw.map((e) => (isEntry(e) && e.source !== 'desktop' && e.deviceToken === was ? { ...e, deviceToken: token, joinedAt: Date.now() } : e)))
    const old = (e: unknown): e is HandoffEntry => isEntry(e) && e.source !== 'desktop' && e.deviceToken !== token
    const at = [...new Set((JSON.parse(readFileSync(file, 'utf8')) as unknown[]).filter(old).map((e) => norm(e.url)))]
    const is = await Promise.all(at.map((u) => u === norm(url) || verifyDevice(u, token, f))), dead = new Set(at.filter((_, i) => is[i]))
    if (dead.size) rewrite(root, (raw) => raw.filter((e) => !old(e) || !dead.has(norm(e.url))))
  } catch { /* not readable: left as it is */ }
}

/** The pairing with this token was made in the terminal: the daemon serves that server whatever the app's own list says. By token: the app may hold it under another address, and a server keeps one per computer. */
export function joinedInTerminal(root: string, token: string): boolean {
  try { return (JSON.parse(readFileSync(join(root, 'daemon-servers.json'), 'utf8')) as HandoffEntry[]).some((e) => typeof e?.url === 'string' && e.source !== 'desktop' && e.deviceToken === token) } catch { return false }
}

/** The owner ended that computer's access here, so its server runs nothing here either: a join made in the terminal would go on. The app keeps the sign-in, to use that server. */
export function dropJoin(root: string, token: string): void {
  if (joinedInTerminal(root, token)) rewrite(root, (raw) => raw.filter((e) => !isEntry(e) || e.source === 'desktop' || e.deviceToken !== token))
}

/**
 * `tabs-daemon join` already paired this computer (same machine id) with `url`, or with the server that proves there that it gave the token: that token, so the app reuses it instead of
 * redeeming a code the server would refuse with "already paired" (one pairing per computer). Undefined when there is none or the server no longer accepts it. `alone`: it was made without a code, and the server takes one for it.
 */
export async function reusablePairing(root: string, url: string, machineId: string, f: typeof fetch = fetch): Promise<{ token: string; grant: 'owner' | 'device'; alone?: true } | undefined> {
  let raw: unknown
  try { raw = JSON.parse(readFileSync(join(root, 'daemon-servers.json'), 'utf8')) } catch { return undefined }
  const l = (Array.isArray(raw) ? raw : []).filter((x): x is HandoffEntry => isEntry(x) && x.source !== 'desktop')
  let e = l.find((x) => norm(x.url) === norm(url))
  if (!e) { const proven = await Promise.all(l.map((x) => verifyDevice(norm(url), x.deviceToken, f))); e = l.find((_, i) => proven[i]) }
  if (!e) return undefined
  try {
    const r = await f(`${norm(url)}/api/devices/me`, { headers: { authorization: `Bearer ${e.deviceToken}` }, signal: AbortSignal.timeout(5000) })
    const j = (await r.json().catch(() => null)) as { deviceId?: string; grant?: string; alone?: boolean } | null
    if (!r.ok || j?.deviceId !== machineId) return undefined
    return { token: e.deviceToken, grant: j.grant === 'owner' ? 'owner' : 'device', ...(j.alone === true ? { alone: true as const } : {}) }
  } catch { return undefined }
}

/** While this app runs its own daemon the file is only read by a service started later, so a list written before must not outlive the owner's choice (a server removed, or no longer let in). Never creates the file. */
export const refreshHandoff = (root: string, mine: readonly HandoffEntry[]): boolean => existsSync(join(root, 'daemon-servers.json')) && writeHandoff(root, mine)

/** This app is paired with `url` already: the entry it holds, while that server still accepts it. The server refuses a second code for the same computer, so joining again (to change what it may do here) uses this. `alone`: as above. */
export async function heldPairing(backends: readonly Backend[], url: string, machineId: string, f: typeof fetch = fetch): Promise<(Backend & { alone?: true }) | undefined> {
  const mine = backends.filter((x) => x.kind === 'remote' && x.token)
  let b = mine.find((x) => norm(x.url) === norm(url))
  if (!b) { // another address of a server in the list (a link carries the number, the list may hold the name), or a new server: only one that proves it holds a token's hash counts, not a saved address
    const proven = await Promise.all(mine.map((x) => verifyDevice(norm(url), x.token, f)))
    b = mine.find((_, i) => proven[i])
  }
  if (!b) return undefined
  try {
    const r = await f(`${norm(url)}/api/devices/me`, { redirect: 'error', headers: { authorization: `Bearer ${b.token}` }, signal: AbortSignal.timeout(5000) }) // its stored address, or one that just proved itself (the stored one may be dead)
    const j = (await r.json().catch(() => null)) as { deviceId?: string; alone?: boolean } | null
    return r.ok && j?.deviceId === machineId ? { ...b, ...(j.alone === true ? { alone: true as const } : {}) } : undefined
  } catch { return undefined }
}
