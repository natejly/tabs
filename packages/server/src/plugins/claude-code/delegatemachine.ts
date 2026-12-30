import { SETTINGS_PATHS, type CodeMachine, type CodeRepo, type CodeSession } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { sendWake, wakeText } from './botwake.js'
import { isServerMachine, listCodeMachines } from './machines.js'
import { peerById, peerForMachine, peerSession, peerSessions, relayJson, startOnPeer, type PeerRow } from './peers.js'
import { repoMachine } from './repos.js'
import { liveRec, resume, save, steer } from './runner.js'
import { modeNow, unskippable } from './startmode.js'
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

/** A computer's id or name ("auto" is place.ts's to answer first). Throws a plain sentence naming the choices when it cannot run there. */
export function delegateTarget(ctx: Ctx, repo: CodeRepo, want: string): Target {
  const { machines } = listCodeMachines(ctx)
  const names = machines.map((m) => `${m.label} (${m.id})`).join(', ')
  const w = want.trim().toLowerCase()
  const m = machines.find((x) => x.id.toLowerCase() === w || x.label.toLowerCase() === w)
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
interface Remote { id: string; peerId: string; /** The session that started it; for a Bot's, the chat. */ parentId: string; title: string; /** A Bot started it, not a session: that Bot hears how it ended. */ agentId?: string }
const KEY = 'claude_code.remote_tasks'
const all = (ctx: Ctx): Remote[] => { try { const v = JSON.parse(kvGet(ctx.db, KEY) ?? '[]') as Remote[]; return Array.isArray(v) ? v : [] } catch { return [] } }
const put = (ctx: Ctx, l: Remote[]): void => kvSet(ctx.db, KEY, JSON.stringify(l.slice(-200)))
const forget = (ctx: Ctx, r: Remote): void => put(ctx, all(ctx).filter((x) => x.id !== r.id || x.peerId !== r.peerId))
export const remoteTasksOf = (ctx: Ctx, parentId: string): Remote[] => all(ctx).filter((r) => r.parentId === parentId && !r.agentId)

/** Its helpers there that have not reported back yet: each holds one of the parent's slots. */
export const remoteLive = (ctx: Ctx, parentId: string): number => remoteTasksOf(ctx, parentId).length

/** Start the helper on the linked server and remember it, so its end can wake the parent. It gets the parent's mode and taint: that server's own default could be broader. */
export async function startRemote(ctx: Ctx, t: Extract<Target, { kind: 'peer' }>, parentId: string, o: { prompt: string; title?: string; engine: string; model?: string; effort?: string }): Promise<string> {
  const p = liveRec(ctx, parentId) ?? sessions(ctx).get(parentId)
  if (!p) throw new Error('Not started: this session no longer exists.')
  const helper = { parent: p.id, title: p.title.slice(0, 200), source: p.source, ...(p.tainted ? { tainted: true, taintSources: (p.taintSources ?? []).slice(0, 20).map((x) => x.slice(0, 100)) } : {}), ...(unskippable(ctx, p) ? { noSkip: true } : {}) }
  const r = await startOnPeer(ctx, t.peer, { mode: modeNow(ctx, p), helper, repoId: t.repo.id, workspace: 'new', engine: o.engine, prompt: o.prompt, ...(o.title ? { title: o.title } : {}), ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}) }, 'agent', '/api/claude-code/start-helper')
  const b = r.body as { id?: string; message?: string }
  if (r.status === 404 && !b.id) throw new Error(`Not started: Tabs on ${t.peer.name} is too old to keep a helper to this session's permissions. Ask the owner to update Tabs there.`)
  if (r.status >= 300 || !b.id) throw new Error(`Not started: ${t.peer.name} said: ${b.message ?? `HTTP ${r.status}`}`)
  put(ctx, [...all(ctx), { id: b.id, peerId: t.peer.id, parentId, title: (o.title ?? o.prompt.split('\n')[0]!).slice(0, 120) }])
  p.remoteHelpers = (p.remoteHelpers ?? 0) + 1
  save(ctx, p)
  return b.id
}

/** A Bot's coding session on a linked server: started like a helper, in the Bot's mode, but it may have helpers of its own there. */
export async function startForBot(ctx: Ctx, peer: PeerRow, repo: CodeRepo, o: { agentId: string; chat: string; source: Rec['source']; prompt: string; title?: string; engine: string; model?: string; effort?: string; current?: boolean; tainted?: string[] }): Promise<string> {
  const bot = ctx.agents.get(o.agentId)
  if (!bot) throw new Error('Not started: that Bot no longer exists.')
  const helper = { parent: o.chat, title: bot.name.slice(0, 200), source: o.source, bot: true, ...(o.tainted ? { tainted: true, taintSources: o.tainted.slice(0, 20).map((x) => x.slice(0, 100)) } : {}) }
  const r = await startOnPeer(ctx, peer, { mode: modeNow(ctx, { agentId: o.agentId } as Rec), helper, repoId: repo.id, workspace: o.current ? 'current' : 'new', engine: o.engine, prompt: o.prompt, ...(o.title ? { title: o.title.slice(0, 200) } : {}), ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}) }, 'agent', '/api/claude-code/start-helper')
  const b = r.body as { id?: string; title?: string; message?: string }
  if (r.status === 404 && !b.id) throw new Error(`Not started: Tabs on ${peer.name} is too old to keep the session to this Bot's permissions. Ask the owner to update Tabs there.`)
  if (r.status >= 300 || !b.id) throw new Error(`Not started: ${peer.name} said: ${b.message ?? `HTTP ${r.status}`}`)
  put(ctx, [...all(ctx), { id: b.id, peerId: peer.id, parentId: o.chat, agentId: o.agentId, title: (b.title ?? o.title ?? 'Coding session').slice(0, 120) }])
  return b.id
}

/** A tainted helper's words taint the reader, as a Bot's read of a tainted status does. */
export function taintBy(ctx: Ctx, reader: Rec, c: CodeSession & Pick<Rec, 'tainted' | 'taintSources'>): void {
  if (!c.tainted) return
  const p = liveRec(ctx, reader.id) ?? reader
  p.tainted = true
  p.taintSources = [...new Set([...(p.taintSources ?? []), ...(c.taintSources ?? [])])]
  save(ctx, p)
}

/** Its Bot hears how it ended, once. Not readable now: next tick. */
async function tellBot(ctx: Ctx, r: Remote): Promise<void> {
  const p = peerById(ctx, r.peerId)
  if (!p || !ctx.agents.get(r.agentId!)) return forget(ctx, r)
  const c = await peerSession(ctx, p, r.id)
  if (!c || !OVER.has(c.phase ?? '') || c.live) return
  forget(ctx, r)
  const kind = c.phase === 'failed' ? 'failed' : c.phase === 'stopped' ? 'stopped' : 'finished'
  const s = { ...c, agentId: r.agentId!, parent: { agentId: r.agentId!, sessionId: r.parentId } } as Rec
  sendWake(ctx, s, [r.agentId!], `It ran on ${p.name}, on that computer's own Tabs. To add to it, the owner writes in its tab.\n${wakeText(ctx, s, kind)}`, `Coding session "${r.title.slice(0, 80)}" on ${p.name} ${kind}`, true)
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
    const { wakeText: taskText } = await import('./delegate.js') // delegate.ts imports this file
    const rowOf = (r: Remote): CodeSession | undefined => seen.find((x) => x.id === r.id && x.peer?.id === r.peerId)
    const isOver = (c: CodeSession | undefined): c is CodeSession => !!c && OVER.has(c.phase ?? '') && !c.live
    const parentOf = (r: Remote): Rec | undefined => { const p = liveRec(ctx, r.parentId) ?? sessions(ctx).get(r.parentId); return p && !p.discardedAt && p.state !== 'stopped' ? p : undefined }
    const over: Remote[] = []
    for (const r of list) {
      if (!isOver(rowOf(r))) continue
      if (r.agentId) { await tellBot(ctx, r); continue }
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
        const text = taskText(full as never).replace(/^Delegated task/, `Delegated task (on ${rowOf(r)!.peer!.label})`)
        taintBy(ctx, p, full)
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

const onPeer = (ctx: Ctx, r: Remote): PeerRow => { const p = peerById(ctx, r.peerId); if (!p) throw new Error('The computer that runs this helper is no longer linked.'); return p }

/** task_status for one of them. */
export async function remoteDetail(ctx: Ctx, parent: Rec, r: Remote): Promise<string> {
  const c = await peerSession(ctx, onPeer(ctx, r), r.id)
  if (!c) return `${r.id} · ${r.title} · not reachable now. Its result still comes to you when that computer is back.`
  taintBy(ctx, parent, c)
  const { wakeText: taskText } = await import('./delegate.js')
  return taskText(c as Rec)
}

/** task_cancel for one of them. */
export async function remoteCancel(ctx: Ctx, r: Remote): Promise<string> {
  const p = onPeer(ctx, r)
  const out = await relayJson(ctx, p, 'POST', `/api/claude-code/sessions/${encodeURIComponent(r.id)}/stop`, {}, 30_000)
  if (!out.ok && out.status !== 404) throw new Error(`Not stopped: ${p.name} said: ${out.message}`)
  forget(ctx, r)
  return out.ok ? `Stopped "${r.title}" on ${p.name}. Its worktree and commits stay there.` : `"${r.title}" is no longer on ${p.name}.`
}
