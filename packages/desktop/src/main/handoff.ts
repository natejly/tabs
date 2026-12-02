import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Backend, LocalExecDaemonState } from '@boathouse/protocol'
// One daemon per computer. When a standalone (headless service) daemon already owns this data root, the app spawns none: it writes its remote
// backends into <dataRoot>/daemon-servers.json (marked source:'desktop') and that daemon serves them. Pure file logic, no electron, so it is testable.

export interface HandoffEntry { url: string; deviceToken: string; label?: string; source?: 'desktop' }
const norm = (u: string): string => { try { const x = new URL(u); return x.origin + x.pathname.replace(/\/+$/, '') } catch { return u } }
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }

/** The live standalone daemon that owns this data root, if any (not `ownPid`, i.e. never the daemon this app started). */
export function standaloneOwner(root: string, ownPid?: number, isAlive: (pid: number) => boolean = alive): LocalExecDaemonState | null {
  let d: LocalExecDaemonState
  try { d = JSON.parse(readFileSync(join(root, 'local-exec-daemon.json'), 'utf8')) } catch { return null }
  return d?.standalone && d.pid !== ownPid && isAlive(d.pid) ? d : null
}

/** The local server is already served by the standalone daemon; every remote backend goes in with this app's own device token for it. */
export const desktopEntries = (backends: readonly Backend[]): HandoffEntry[] =>
  backends.filter((b) => b.kind === 'remote' && b.token).map((b) => ({ url: b.url.replace(/\/+$/, ''), deviceToken: b.token, label: b.name, source: 'desktop' as const }))

/** Keeps every entry the owner joined by hand, replaces all desktop-sourced ones (so a removed backend disappears). A hand-joined entry for the same address wins. */
export function mergeEntries(existing: unknown, mine: readonly HandoffEntry[]): HandoffEntry[] {
  const theirs = (Array.isArray(existing) ? existing : []).filter((e): e is HandoffEntry => typeof e?.url === 'string' && typeof e.deviceToken === 'string' && e.source !== 'desktop')
  const taken = new Set(theirs.map((e) => norm(e.url)))
  return [...theirs, ...mine.filter((e) => !taken.has(norm(e.url)))]
}

/** Atomic 0600 write, only when the list changed (the daemon polls the file). Returns whether it wrote. */
export function writeHandoff(root: string, mine: readonly HandoffEntry[]): boolean {
  const f = join(root, 'daemon-servers.json')
  let raw: unknown, before = ''
  try { before = readFileSync(f, 'utf8'); raw = JSON.parse(before) } catch { raw = [] }
  const text = JSON.stringify(mergeEntries(raw, mine), null, 2)
  if (text === before) return false
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, text, { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, f)
  return true
}
