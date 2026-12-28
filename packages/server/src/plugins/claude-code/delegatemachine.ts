import { SETTINGS_PATHS, type CodeMachine, type CodeRepo, type CodeSession } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { balanced } from './balance.js'
import { isServerMachine, listCodeMachines } from './machines.js'
import { peerById, peerForMachine, peerSession, peerSessions, startOnPeer, type PeerRow } from './peers.js'
import { repoMachine } from './repos.js'
import { liveRec, resume, steer } from './runner.js'
import { config, sessions, type Rec } from './store.js'

/**
 * delegate_task `machine`: the helper runs on another computer, in that computer's copy of the project (the same name).
 *  - a computer this server drives through its daemon: an ordinary session of this server, on that computer (no worktree there);
 *  - a computer with its own linked Tabs server: the helper is started there and owned there; this server keeps a record, and its end wakes the parent like a local helper's.
 */
export type Target =
  | { kind: 'here' }
  | { kind: 'daemon'; repo: CodeRepo; machine: CodeMachine }
  | { kind: 'peer'; repo: CodeRepo; machine: CodeMachine; peer: PeerRow }

const sameName = (a: CodeRepo, b: CodeRepo): boolean => a.label.toLowerCase() === b.label.toLowerCase() && a.vcs !== 'none' && b.vcs !== 'none'

/** "auto", a computer's id or name. Throws a plain sentence naming the choices when it cannot run there. */
export function delegateTarget(ctx: Ctx, repo: CodeRepo, want: string): Target {
  const { machines } = listCodeMachines(ctx)
  const names = machines.map((m) => `${m.label} (${m.id})`).join(', ')
  const w = want.trim().toLowerCase()
  let m: CodeMachine | undefined
  if (w === 'auto') {
    const pick = balanced(ctx, repo, Date.now(), true)
    m = pick ? machines.find((x) => x.id === pick.machineId) : undefined
    if (!m) return { kind: 'here' }
  } else m = machines.find((x) => x.id.toLowerCase() === w || x.label.toLowerCase() === w)
  if (!m) throw new Error(`No computer "${want.slice(0, 60)}". The ones this server knows: ${names}.`)
  if (!m.canRun) throw new Error(m.reason ?? `${m.label} cannot run coding sessions right now.`)
  const peer = m.peerId ? peerById(ctx, m.peerId) : peerForMachine(ctx, m.id)
  const mine = (r: CodeRepo): boolean => (peer ? peerForMachine(ctx, repoMachine(r))?.id === peer.id : m!.server ? isServerMachine(ctx, repoMachine(r)) : repoMachine(r) === m!.id)
  if (mine(repo)) return peer ? { kind: 'peer', repo, machine: m, peer } : m.server ? { kind: 'here' } : { kind: 'daemon', repo, machine: m }
  const copy = config(ctx).repos.find((r) => sameName(r, repo) && mine(r))
  if (!copy) throw new Error(`${m.label} has no copy of "${repo.label}". Add its folder there in ${SETTINGS_PATHS.projects} first.`)
  return peer ? { kind: 'peer', repo: copy, machine: m, peer } : m.server ? { kind: 'here' } : { kind: 'daemon', repo: copy, machine: m }
}

/** list_engines: the computers a helper can run on. */
export function machineLines(ctx: Ctx, repo: CodeRepo | undefined): string[] {
  const { machines } = listCodeMachines(ctx)
  return machines.map((m) => {
    let has = ''
    if (repo) { try { has = delegateTarget(ctx, repo, m.id).kind === 'here' && !m.server ? '' : ' · has this project' } catch { has = m.canRun ? ' · no copy of this project' : '' } }
    return `machine ${m.id} · ${m.label}${m.server ? ' (this server)' : ''} · ${m.canRun ? 'ready' : `not ready: ${m.reason ?? 'offline'}`}${has}`
  })
}

// ---- helpers owned by a linked server ----
interface Remote { id: string; peerId: string; parentId: string; title: string }
const KEY = 'claude_code.remote_tasks'
const all = (ctx: Ctx): Remote[] => { try { const v = JSON.parse(kvGet(ctx.db, KEY) ?? '[]') as Remote[]; return Array.isArray(v) ? v : [] } catch { return [] } }
const put = (ctx: Ctx, l: Remote[]): void => kvSet(ctx.db, KEY, JSON.stringify(l.slice(-200)))
const forget = (ctx: Ctx, r: Remote): void => put(ctx, all(ctx).filter((x) => x.id !== r.id || x.peerId !== r.peerId))
export const remoteTasksOf = (ctx: Ctx, parentId: string): Remote[] => all(ctx).filter((r) => r.parentId === parentId)

/** Start the helper on the linked server and remember it, so its end can wake the parent. */
export async function startRemote(ctx: Ctx, t: Extract<Target, { kind: 'peer' }>, parentId: string, o: { prompt: string; title?: string; engine: string; model?: string; effort?: string }): Promise<string> {
  const r = await startOnPeer(ctx, t.peer, { repoId: t.repo.id, workspace: 'new', engine: o.engine, prompt: o.prompt, ...(o.title ? { title: o.title } : {}), ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}) }, 'agent')
  const b = r.body as { id?: string; message?: string }
  if (r.status >= 300 || !b.id) throw new Error(`Not started: ${t.peer.name} said: ${b.message ?? `HTTP ${r.status}`}`)
  put(ctx, [...all(ctx), { id: b.id, peerId: t.peer.id, parentId, title: (o.title ?? o.prompt.split('\n')[0]!).slice(0, 120) }])
  return b.id
}

const OVER = new Set(['ready', 'no_changes', 'failed', 'stopped', 'done'])
let ticking = false
/** Every 20 s: a remote helper whose run is over wakes its parent once, then is forgotten. A helper that vanished from its server is dropped after the same wake attempt says so. */
export async function remoteTick(ctx: Ctx): Promise<void> {
  const list = all(ctx)
  if (!list.length || ticking) return
  ticking = true
  try {
    const seen = await peerSessions(ctx)
    const { wakeText } = await import('./delegate.js') // delegate.ts imports this file
    const rowOf = (r: Remote): CodeSession | undefined => seen.find((x) => x.id === r.id && x.peer?.id === r.peerId)
    const isOver = (c: CodeSession | undefined): c is CodeSession => !!c && OVER.has(c.phase ?? '') && !c.live
    const parentOf = (r: Remote): Rec | undefined => { const p = liveRec(ctx, r.parentId) ?? sessions(ctx).get(r.parentId); return p && !p.discardedAt && p.state !== 'stopped' ? p : undefined }
    const over: Remote[] = []
    for (const r of list) {
      if (!isOver(rowOf(r))) continue
      const p = parentOf(r)
      if (!p) forget(ctx, r)
      else if (liveRec(ctx, p.id) || (p.state === 'idle' && !p.archivedAt)) over.push(r) // any other parent takes nothing now: not worth reading the helper for
    }
    // The list row has no last message. All at once, and none from a computer known to be silent: a tick must not wait for one after the other.
    const read = await Promise.all(over.map((r) => { const peer = rowOf(r)!.peer!.online === false ? undefined : peerById(ctx, r.peerId); return peer && peerSession(ctx, peer, r.id) }))
    for (const [i, r] of over.entries()) {
      const p = parentOf(r), full = read[i]
      if (!p) { forget(ctx, r); continue }
      if (!isOver(full)) continue // not reachable now, or at work again: next tick
      try {
        const text = wakeText(full as never).replace(/^Delegated task/, `Delegated task (on ${rowOf(r)!.peer!.label})`)
        if (liveRec(ctx, p.id)) await steer(ctx, p.id, text, 'next', undefined, undefined, { from: 'system' })
        else if (p.state !== 'idle' || (await resume(ctx, p.id, text, undefined, undefined, { from: 'system' }))) continue
        forget(ctx, r) // one by one, from the list as it is now: a helper may have been started while this tick waited
        ctx.audit.log('code_task_wake', p.agentId, { task: r.id, parent: p.id, outcome: 'delivered', peer: r.peerId })
      } catch { /* next tick */ }
    }
  } catch { /* a linked server is unreachable: next tick */ } finally { ticking = false }
}
export function startRemoteTasks(ctx: Ctx): () => void {
  const t = setInterval(() => void remoteTick(ctx), 20_000)
  t.unref()
  return () => clearInterval(t)
}

/** task_status lines for the parent's remote helpers. */
export async function remoteStatus(ctx: Ctx, parentId: string): Promise<string[]> {
  const mine = remoteTasksOf(ctx, parentId)
  if (!mine.length) return []
  const seen = await peerSessions(ctx).catch(() => [])
  return mine.map((r) => { const c = seen.find((x) => x.id === r.id); return `${r.id} · ${r.title} · on ${c?.peer?.label ?? 'a linked computer'} · ${c ? (c.phase ?? c.state) : 'not reachable now'}` })
}
