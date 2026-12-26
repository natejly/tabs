import crypto from 'node:crypto'
import { CODE_ENGINES, CODE_LOCAL_MACHINE, type CloudSession, type CodeEngineId, type CodeEvent, type CodeRepo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { redact } from '../../redact.js'
import { errMsg, HttpError } from '../../util.js'
import { git } from '../claude-code/git.js'
import { snapshotContext } from '../claude-code/handoff.js'
import { isServerMachine } from '../claude-code/machines.js'
import { KEEP } from '../claude-code/move.js'
import { addRepo } from '../claude-code/repos.js'
import { create } from '../claude-code/runner.js'
import { addEvent, config, events, repoLabel, repoOf, sessions, type Rec } from '../claude-code/store.js'
import { pack, TAMPERED, unpack } from './box.js'
import { CloudError, type Item } from './client.js'
import { device, getRow, live, putRow, queue, rows, rowsOf, setNote, signedOut, type Live } from './state.js'

const SPACE = 'sessions'
/** The summary is sealed under its own name, so a full session cannot stand in for a summary or the reverse. */
const HEAD = 'sessions:head'
const EVENTS_MAX = 8 * 1024 * 1024
const CONTENT_MAX = 32 * 1024 * 1024
const RUNNING_EVERY = 60_000

type Summary = Omit<CloudSession, 'here'>
interface Content { rec: Partial<Record<(typeof KEEP)[number], unknown>>; engine: string; branch?: string; project: string; remote?: string; device: string; events: CodeEvent[] }
/** What this computer last sent for one of its own sessions. */
interface Up { seq: number; hash: string; at: number }
/** What the cloud holds for one session, as last listed. */
interface Head { seq: number; device: string; upload: string; parts: number; summary?: Summary; bad?: boolean }

const up = queue()
const pulls = queue()
export const uploading = (ctx: Ctx): boolean => up.busy(ctx)
/** Waits for anything under way (erase must not be followed by a late upload). */
export const settle = (ctx: Ctx): Promise<unknown> => Promise.all([up(ctx, async () => {}), pulls(ctx, async () => {})])
export const uploaded = (ctx: Ctx): number => rowsOf<Up>(ctx, 'up:').filter((r) => r.hash).length

// ---- upload ----
const lastSeq = (ctx: Ctx, id: string): number => (ctx.db.prepare('SELECT MAX(seq) m FROM claude_code_events WHERE session_id=?').get(id) as { m: number | null }).m ?? 0
const running = (s: Rec): boolean => s.state === 'running' || s.state === 'waiting'
/** Only the computer a session lives on uploads it. */
const mine = (s: Rec): boolean => !s.archivedAt && !s.sideOf && !s.remote && !s.remoteRun && !s.peer

/** An origin address without any login or token in it. */
export function cleanRemote(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  if (s.includes('://')) {
    try { const u = new URL(s); u.username = ''; u.password = ''; u.search = ''; u.hash = ''; return u.protocol === 'file:' ? '' : u.href } catch { return '' }
  }
  const scp = /^(?:[^/@]*@)?([\w.-]{2,}):(?!\/\/)([^?#\s]*)/.exec(s)
  return scp ? `${scp[1]}:${scp[2]}` : '' // a local path says nothing on another computer
}
/** Two addresses of one repository compare equal: ssh, https, with or without `.git`. */
const remoteId = (r: string): string => {
  const s = r.includes('://') ? r.replace(/^[^:]+:\/\//, '') : r.replace(':', '/')
  return s.replace(/\/+$/, '').replace(/\.git$/, '').replace(/^([^/]+?)(:\d+)?\//, '$1/').toLowerCase()
}
const originRemote = async (dir: string): Promise<string> => cleanRemote(await git(dir, ['remote', 'get-url', 'origin']).catch(() => ''))

/** Newest events back until the size limit, kept in order. */
function history(ctx: Ctx, id: string): CodeEvent[] {
  const all: CodeEvent[] = []
  for (let after = 0; ;) { const page = events(ctx, id, after, 1000); if (!page.length) break; all.push(...page); after = page[page.length - 1]!.seq }
  let n = 0, from = all.length
  while (from > 0 && (n += JSON.stringify(all[from - 1]).length) <= EVENTS_MAX) from--
  return all.slice(from)
}

async function send(ctx: Ctx, l: Live, s: Rec, hash: string, seq: number): Promise<void> {
  const d = device(ctx)
  const repo = s.scratch ? undefined : repoOf(ctx, s.repoId)
  const remote = repo && isServerMachine(ctx, repo.machineId) ? await originRemote(repo.path) : ''
  const evs = history(ctx, s.id)
  const rec: Content['rec'] = {}
  for (const k of KEEP) if (s[k] !== undefined) rec[k] = s[k]
  const project = repoLabel(ctx, s).slice(0, 200)
  const engine = s.engine ?? 'claude-code'
  const content: Content = { rec, engine, ...(s.branch ? { branch: s.branch } : {}), project, ...(remote ? { remote } : {}), device: d.name, events: evs }
  const summary: Summary = { id: s.id, title: s.title.slice(0, 200), project, engine, ...(s.branch ? { branch: s.branch.slice(0, 200) } : {}), device: d.name, updatedAt: evs[evs.length - 1]?.at ?? s.endedAt ?? s.createdAt, turns: s.turns, running: running(s) }
  if (!l.ok()) return
  await l.cloud.put(SPACE, s.id, pack(l.key, SPACE, s.id, content), { head: pack(l.key, HEAD, s.id, summary).toString('base64') })
  if (l.ok()) putRow(ctx, `up:${s.id}`, { seq, hash, at: Date.now() })
}

/** Sends what changed and takes back what was deleted here. `force` = the owner asked, so a running session is not held to once a minute. */
export function upload(ctx: Ctx, force = false): Promise<void> {
  return up(ctx, async () => {
    const l = live(ctx)
    if (!l || getRow<{ sessions: boolean }>(ctx, 'settings')?.sessions === false) return
    let failed: string | undefined
    try {
      await pull(ctx)
      const d = device(ctx)
      const here = new Set(sessions(ctx).list().map((s) => s.id))
      for (const r of rowsOf<Up>(ctx, 'up:')) {
        const id = r.id.slice(3)
        if (here.has(id) || !l.ok()) continue
        const head = getRow<Head>(ctx, `head:${id}`)
        if (head && head.device === d.id) await l.cloud.remove(SPACE, id) // one moved to another computer is that computer's now
        rows(ctx).del(r.id)
      }
      for (const s of sessions(ctx).list().filter(mine)) {
        if (!l.ok()) return
        const before = getRow<Up>(ctx, `up:${s.id}`)
        const seq = lastSeq(ctx, s.id)
        if (!seq && !s.prompt && !before) continue // an empty new session is nothing to sync yet
        const hash = crypto.createHash('sha256').update(JSON.stringify([KEEP.map((k) => s[k]), s.engine, s.branch, running(s), repoLabel(ctx, s), d.name])).digest('hex')
        if (before && before.seq === seq && before.hash === hash) continue
        if (!force && running(s) && before && Date.now() - before.at < RUNNING_EVERY) continue
        try { await send(ctx, l, s, hash, seq) } catch (e) {
          if (!(e instanceof CloudError && e.upstream === 413)) throw e // anything but one oversized session stops the pass
          failed = `"${s.title.slice(0, 80)}" is too large to sync`
        }
      }
    } catch (e) {
      failed = redact(errMsg(e))
      signedOut(ctx, l, e)
    }
    if (l.ok()) setNote(ctx, 'sessions', { lastAt: Date.now(), ...(failed ? { error: failed } : {}) })
  })
}

// ---- other computers' sessions ----
function summaryOf(l: Live, i: Item): Summary {
  const s = unpack(l.key, HEAD, i.key, Buffer.from(i.head, 'base64'), 64 * 1024) as Summary
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '')
  return { id: i.key, title: str(s.title), project: str(s.project), engine: str(s.engine), ...(s.branch ? { branch: str(s.branch) } : {}), device: str(s.device), updatedAt: Number(s.updatedAt) || 0, turns: Number(s.turns) || 0, running: s.running === true }
}

/** Reads what changed in the cloud since last time. */
export function pull(ctx: Ctx): Promise<void> {
  return pulls(ctx, async () => {
    const l = live(ctx)
    if (!l) return
    const since = getRow<{ seq: number }>(ctx, 'cursor')?.seq ?? 0
    const items = await l.cloud.list(SPACE, since)
    if (!l.ok()) return
    const d = device(ctx)
    for (const i of items) {
      if (i.gone) { rows(ctx).del(`head:${i.key}`); continue }
      const h: Head = { seq: i.seq, device: i.device, upload: i.upload, parts: i.parts }
      if (i.device !== d.id) try { h.summary = summaryOf(l, i) } catch { h.bad = true }
      putRow(ctx, `head:${i.key}`, h)
    }
    if (items.length) putRow(ctx, 'cursor', { seq: items[items.length - 1]!.seq })
  })
}

/** The session here that already continues this one. */
const copyOf = (ctx: Ctx, id: string): string | undefined => {
  const to = getRow<{ session: string }>(ctx, `from:${id}`)?.session
  return to && sessions(ctx).get(to) ? to : undefined
}
const isHere = (ctx: Ctx, id: string): boolean => !!copyOf(ctx, id)
/** A session this computer uploaded or holds is never listed as another's. */
const foreign = (ctx: Ctx, id: string): boolean => !getRow(ctx, `up:${id}`) && !sessions(ctx).get(id)
export const badHeads = (ctx: Ctx): number => rowsOf<Head>(ctx, 'head:').filter((h) => h.bad).length

export function others(ctx: Ctx): CloudSession[] {
  return rowsOf<Head>(ctx, 'head:').flatMap((h) => (h.summary && foreign(ctx, h.summary.id) ? [{ ...h.summary, here: isHere(ctx, h.summary.id) }] : [])).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** One other computer's session, opened and checked. */
async function open(ctx: Ctx, id: string): Promise<{ summary: CloudSession; content: Content }> {
  const l = live(ctx)
  if (!l) throw new HttpError(409, 'Connect Tabs Cloud first')
  try {
    await pull(ctx)
    const h = getRow<Head>(ctx, `head:${id}`)
    if (h?.bad) throw new HttpError(409, TAMPERED)
    if (!h?.summary || !foreign(ctx, id)) throw new HttpError(404, 'No such session in Tabs Cloud')
    const blob = await l.cloud.get(SPACE, id, h)
    let c: Content
    try { c = unpack(l.key, SPACE, id, blob, CONTENT_MAX) as Content } catch (e) { throw new HttpError(409, errMsg(e)) }
    if (!c?.rec || !Array.isArray(c.events)) throw new HttpError(409, TAMPERED)
    return { summary: { ...h.summary, here: isHere(ctx, id) }, content: { ...c, events: clean(c.events) } }
  } catch (e) { signedOut(ctx, l, e); throw e }
}

/** Events fit to store here: in order, and without pointers to files that stayed on the other computer. */
function clean(evs: CodeEvent[]): CodeEvent[] {
  let last = 0
  return evs.flatMap((e): CodeEvent[] => {
    if (!e || typeof e !== 'object' || typeof e.kind !== 'string' || !Number.isSafeInteger(e.seq) || e.seq <= last || typeof e.at !== 'number') return []
    if (e.kind === 'media' || e.kind === 'mcp_app') return []
    if ((e.kind === 'text' || e.kind === 'note') && typeof e.text !== 'string') return []
    last = e.seq
    const { attachments: _a, images: _i, ...rest } = e as CodeEvent & { attachments?: unknown; images?: unknown }
    return [rest as CodeEvent]
  })
}
/** Without the rows a rewind made void. */
const current = (evs: CodeEvent[]): CodeEvent[] => evs.reduce<CodeEvent[]>((out, e) => (e.kind === 'rewind' ? out.filter((x) => x.seq <= e.after) : [...out, e]), [])

const SENT = /^(?:Owner|Bot|Relay|Terminal)(?: \(queued\))?: /
export interface Line { who: 'owner' | 'assistant' | 'bot' | 'note'; text: string }
export async function read(ctx: Ctx, id: string): Promise<CloudSession & { prompt: string; lines: Line[] }> {
  const { summary, content } = await open(ctx, id)
  const lines = current(content.events).flatMap((e): Line[] => {
    if (e.kind === 'text') return e.agent ? [] : [{ who: 'assistant', text: e.text }]
    if (e.kind !== 'note') return []
    const who = e.from === 'owner' || e.from === 'terminal' ? 'owner' as const : e.from === 'bot' ? 'bot' as const : 'note' as const
    return [{ who, text: who === 'note' ? e.text : e.text.replace(SENT, '') }]
  })
  return { ...summary, prompt: String(content.rec.prompt ?? ''), lines: lines.slice(-500) }
}

// ---- continue here ----
export type Continued = { sessionId: string } | { needsFolder: true; error: string; project: string; remote?: string }

/** A folder here for the same project: by origin address, then by name. */
async function projectFor(ctx: Ctx, c: Content): Promise<CodeRepo | undefined> {
  const local = config(ctx).repos.filter((r) => isServerMachine(ctx, r.machineId))
  const want = c.remote ? remoteId(String(c.remote)) : ''
  if (want) for (const r of local) { const have = await originRemote(r.path); if (have && remoteId(have) === want) return r }
  return local.find((r) => r.label.toLowerCase() === String(c.project).toLowerCase())
}

const starting = queue()
/** A NEW idle session here with the other one's history: nothing runs until the owner sends a message. */
export function continueHere(ctx: Ctx, id: string, path?: string): Promise<Continued> {
  return starting(ctx, async () => {
    const had = path ? undefined : copyOf(ctx, id) // a picked folder asks for a fresh one
    if (had) return { sessionId: had }
    const { summary, content: c } = await open(ctx, id)
    const repo = path ? (await addRepo(ctx, path)).repo : await projectFor(ctx, c)
    if (!repo) return { needsFolder: true, error: `No project here matches "${summary.project}". Pick its folder on this computer.`, project: summary.project, ...(c.remote ? { remote: cleanRemote(String(c.remote)) } : {}) }
    const title = (summary.title || 'Synced session').slice(0, 200)
    const make = (engine?: CodeEngineId) => create(ctx, {
      agentId: ctx.agents.ensureMain().id, source: 'user', origin: 'user', repoId: repo.id, machineId: repo.machineId ?? CODE_LOCAL_MACHINE, // named, so load balancing cannot send it elsewhere
      prompt: '', title, bots: [], worktree: 'none',
      tainted: true, taintSources: ['session-mention'], ...(engine ? { engine } : {}),
    })
    let engineNote = ''
    let made: Awaited<ReturnType<typeof make>>
    try { made = await make(CODE_ENGINES.find((e) => e === c.engine)) } catch (e) {
      made = await make()
      engineNote = ` Its engine is not available here (${errMsg(e).slice(0, 150)}), so it uses your usual one.`
    }
    if ('needsConfirmation' in made) throw new HttpError(409, 'This computer is low on memory. Free some and try again.')
    const rec = made as Rec
    ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(rec.id)
    const ins = ctx.db.prepare('INSERT OR REPLACE INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)')
    ctx.db.transaction(() => { for (const e of c.events) ins.run(rec.id, e.seq, JSON.stringify(e)) })()
    const now = sessions(ctx).get(rec.id) ?? rec
    // Only words and the title travel: a mode, goal or account from a synced copy must not decide what this computer allows.
    now.nextCtx = snapshotContext(title, String(c.rec.prompt ?? ''), current(c.events))
    if (typeof c.rec.model === 'string' && (now.engine ?? 'claude-code') === c.engine && /^[\w.:[\]-]{1,80}$/.test(c.rec.model)) now.model = c.rec.model
    sessions(ctx).put(now)
    addEvent(ctx, rec.id, { kind: 'note', text: `Continued from ${summary.device || 'another computer'}. Nothing runs until you send a message.${engineNote}` })
    putRow(ctx, `from:${id}`, { session: rec.id })
    ctx.audit.log('cloudsync_continue', rec.agentId, { sessionId: rec.id, from: id, project: repo.label })
    return { sessionId: rec.id }
  })
}
