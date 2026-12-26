import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { CODE_ENGINES, CODE_ENGINE_LABELS, SETTINGS_PATHS, type CodeEngineId } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError } from '../../util.js'
import { quiet } from './automove.js'
import { addEvent, config, events, repoOf, sessions, type Rec } from './store.js'
import { git } from './git.js'
import { DEFAULT_PROJECTS_ROOT } from './addproject.js'
import { buildDigest } from './handoff.js'
import { budgetFor } from './handoffbudget.js'
import { carried, insertMoved, Moved } from './movedevents.js'
import { isServerMachine, machineLabel } from './machines.js'
import { peerById, peerForMachine, relayJson, type PeerRow } from './peers.js'
import { addRepo, repoMachine } from './repos.js'
import { create, liveRec, resume, save, stopConfirmed } from './runner.js'

/**
 * Continue a session on another computer's own Tabs server (T3 "Continue on another machine"). The session's conversation goes as the same digest a "Continue on another engine"
 * uses, its code as: the commits no remote has (a git bundle), the uncommitted edits (a binary patch) and the new files; the other server makes a new worktree from the same
 * commit, lays the edits on it and starts a session there. This server's copy ends and links to it (read-only). Nothing is deleted here. A folder with no git moves whole.
 * Off the owner's say-so nothing moves: owner only, an idle session, a linked server, at most 10,000 files and 44 MiB.
 */
// 44 MiB: carried as base64 it must fit the 64 MiB JSON request cap (http.ts)
export const PACK_LIMIT = { bytes: 44 * 1024 * 1024, entries: 10_000 }
const SHA = /^[0-9a-f]{40,64}$/
const BRANCH = /^(?!-)(?!.*\.\.)[\w./-]{1,100}$/
const SKIP_DIRS = new Set(['.git', 'node_modules'])

export const Pack = z.object({
  plain: z.boolean().optional(), // a folder with no git: `files` is the whole tree
  head: z.string().regex(SHA).optional(), branch: z.string().regex(BRANCH).optional(), remoteUrl: z.string().max(500).optional(),
  bundle: z.string().max(80_000_000).optional(), patch: z.string().max(80_000_000).optional(),
  files: z.array(z.object({ path: z.string().min(1).max(500), b64: z.string().max(80_000_000), exec: z.boolean().optional() })).max(PACK_LIMIT.entries),
}).strict()
export const ContinueBody = z.object({
  id: z.string().min(1).max(100), from: z.string().max(100), label: z.string().min(1).max(200), title: z.string().max(200), engine: z.enum(CODE_ENGINES), model: z.string().max(100).optional(), effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  digest: z.string().max(400_000), pack: Pack, clone: z.boolean().optional(),
  events: Moved.optional(), taint: z.array(z.string().max(100)).max(50).optional(),
}).strict()
export type ContinueBody = z.infer<typeof ContinueBody>
type Pack = z.infer<typeof Pack>

const b64 = (b: Buffer | string): string => Buffer.from(b).toString('base64')
const kib = (n: number): string => `${Math.round(n / 1024 / 1024)} MiB`
const tooBig = (): HttpError => new HttpError(413, `Too much to move: the limit is ${PACK_LIMIT.entries.toLocaleString('en-US')} files and ${kib(PACK_LIMIT.bytes)} of changes. Commit and push it, then start the work on the other computer.`)

/** The folder as files: tracked-or-new files (git) or every file (a plain folder), never `.git`, `node_modules`, links or devices. Exported for the test. */
export function filesOf(root: string, rels: string[], budget: { bytes: number }): Pack['files'] {
  const out: Pack['files'] = []
  for (const rel of rels) {
    if (out.length >= PACK_LIMIT.entries) throw tooBig()
    const f = path.join(root, rel)
    const st = fs.lstatSync(f, { throwIfNoEntry: false })
    if (!st?.isFile()) continue
    budget.bytes -= st.size
    if (budget.bytes < 0) throw tooBig()
    out.push({ path: rel.split(path.sep).join('/'), b64: b64(fs.readFileSync(f)), ...(st.mode & 0o111 ? { exec: true } : {}) })
  }
  return out
}
function walk(root: string, dir = '', acc: string[] = []): string[] {
  for (const d of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (SKIP_DIRS.has(d.name)) continue
    const rel = path.join(dir, d.name)
    if (d.isDirectory()) walk(root, rel, acc)
    else if (d.isFile()) acc.push(rel)
    if (acc.length > PACK_LIMIT.entries) throw tooBig()
  }
  return acc
}

/** What to send for `cwd`: see the header. */
export async function packOf(cwd: string, plain: boolean): Promise<Pack> {
  const budget = { bytes: PACK_LIMIT.bytes }
  if (plain) return { plain: true, files: filesOf(cwd, walk(cwd), budget) }
  const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim()
  if (!SHA.test(head)) throw new HttpError(409, 'This session has no commit yet, so there is nothing to carry over. Commit first.')
  const remoteUrl = (await git(cwd, ['remote', 'get-url', 'origin']).catch(() => '')).trim() || undefined
  const branch = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-move-'))
  try {
    let bundle: string | undefined
    try { await git(cwd, ['bundle', 'create', path.join(tmp, 'b'), 'HEAD', '--not', '--remotes'], { timeout: 120_000 }); const st = fs.statSync(path.join(tmp, 'b')); budget.bytes -= st.size; if (budget.bytes < 0) throw tooBig(); bundle = b64(fs.readFileSync(path.join(tmp, 'b'))) } catch (e) { if (e instanceof HttpError) throw e } // git refuses an empty bundle: every commit is already on a remote
    const patch = await git(cwd, ['diff', '--binary', '--no-ext-diff', '--no-textconv', 'HEAD', '--'], { maxBuffer: PACK_LIMIT.bytes, timeout: 120_000 })
    budget.bytes -= Buffer.byteLength(patch); if (budget.bytes < 0) throw tooBig()
    const untracked = (await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], { maxBuffer: 16 * 1024 * 1024 })).split('\0').filter(Boolean)
    if (untracked.length > PACK_LIMIT.entries) throw tooBig()
    return { head, ...(branch && branch !== 'HEAD' && BRANCH.test(branch) ? { branch } : {}), ...(remoteUrl ? { remoteUrl } : {}), ...(bundle ? { bundle } : {}), ...(patch.trim() ? { patch: b64(patch) } : {}), files: filesOf(cwd, untracked, budget) }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

/** The one place a name from outside becomes a path under `root`: relative, no `..`, no `.git`, and never through a link. */
export function safeJoin(root: string, rel: string): string {
  const parts = rel.split('/')
  if (!rel || path.isAbsolute(rel) || rel.includes('\0') || parts.some((p) => p === '..' || p === '.' || p === '' || p.toLowerCase() === '.git')) throw new HttpError(400, `Not a path inside the project: ${rel.slice(0, 80)}`)
  const dest = path.join(root, ...parts)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const base = fs.realpathSync(root)
  if (!(fs.realpathSync(path.dirname(dest)) + path.sep).startsWith(base + path.sep)) throw new HttpError(400, `Not a path inside the project: ${rel.slice(0, 80)}`)
  if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) throw new HttpError(400, `Not a path inside the project: ${rel.slice(0, 80)}`)
  return dest
}
const write = (root: string, files: Pack['files']): void => { for (const f of files) fs.writeFileSync(safeJoin(root, f.path), Buffer.from(f.b64, 'base64'), { mode: f.exec ? 0o755 : 0o644 }) }
const slug = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '').slice(0, 40) || 'project'
const urlKey = (u: string | undefined): string => (u ?? '').trim().toLowerCase().replace(/\.git$/, '').replace(/^[a-z+]+:\/\/([^@/]+@)?/, '').replace(/^[^@/]+@/, '').replace(':', '/')

/** Where a project that is not here yet goes: beside the other projects Tabs makes. Never the data folder, which no session may open (it holds the keys). */
const arrivalDir = (h: Pick<ContinueBody, 'id' | 'label'>): string => path.join(DEFAULT_PROJECTS_ROOT(), `${slug(h.label)}-${h.id.replace(/[^\w-]/g, '').slice(0, 8)}`)

/** The receiving half: find (or, if the sender said so, clone) the project here, make a worktree from the sender's commit, lay the edits on it, start the session. */
export async function acceptContinue(ctx: Ctx, h: ContinueBody): Promise<{ id: string }> {
  const p = h.pack
  let repo = config(ctx).repos.find((r) => isServerMachine(ctx, repoMachine(r)) && r.label.toLowerCase() === h.label.toLowerCase() && (p.plain ? r.vcs === 'none' : r.vcs !== 'none'))
  let cloned = false
  if (repo && p.remoteUrl && !p.plain) { const mine = (await git(repo.path, ['remote', 'get-url', 'origin']).catch(() => '')).trim(); if (mine && urlKey(mine) !== urlKey(p.remoteUrl)) repo = undefined } // same name, other project
  if (!repo && p.plain) {
    const dest = arrivalDir(h)
    fs.mkdirSync(dest, { recursive: true })
    write(dest, p.files)
    repo = (await addRepo(ctx, dest, h.label)).repo
  } else if (!repo) {
    if (!h.clone || !p.remoteUrl) throw new HttpError(409, `This computer does not have the project "${h.label}". Add its folder in ${SETTINGS_PATHS.codingAgents} here, or move it again with "Clone the project there" on.`)
    const dest = arrivalDir(h)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    await git(os.tmpdir(), ['clone', '--', p.remoteUrl, dest], { timeout: 600_000 }).catch((e) => { throw new HttpError(409, `Cloning "${h.label}" failed: ${errMsg(e).slice(0, 200)}`) })
    repo = (await addRepo(ctx, dest, h.label)).repo
    cloned = true
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-accept-'))
  let rec: Rec
  try {
    if (!p.plain) {
      if (p.bundle) { fs.writeFileSync(path.join(tmp, 'b'), Buffer.from(p.bundle, 'base64')); await git(repo.path, ['fetch', '--no-tags', path.join(tmp, 'b'), `HEAD:refs/tabs-handoff/${h.id.replace(/[^\w-]/g, '').slice(0, 64) || 'x'}`]).catch((e) => { throw new HttpError(409, `The commits did not arrive: ${errMsg(e).slice(0, 200)}. This computer may be missing history the sender has; fetch the project here and try again.`) }) }
      if (!(await git(repo.path, ['cat-file', '-e', p.head!]).then(() => true, () => false))) await git(repo.path, ['fetch', 'origin']).catch(() => {})
      if (!(await git(repo.path, ['cat-file', '-e', p.head!]).then(() => true, () => false))) throw new HttpError(409, `This computer does not have commit ${p.head!.slice(0, 8)}. Push it from the sender first.`)
    }
    const agentId = ctx.agents.ensureMain().id
    const base = { agentId, source: 'user' as const, origin: 'user' as const, repoId: repo.id, prompt: '', title: h.title || 'Moved session', engine: h.engine, ...(h.model ? { model: h.model } : {}), ...(h.effort ? { effort: h.effort } : {}), bots: [] as string[] }
    const made = p.plain ? await create(ctx, { ...base, worktree: 'none' }) : await create(ctx, { ...base, worktree: 'new', startRef: p.head, ...(p.branch ? { branch: p.branch } : {}) }).catch((e) => { if (p.branch) return create(ctx, { ...base, worktree: 'new', startRef: p.head }); throw e }) // the branch name may be taken here
    if ('needsConfirmation' in (made as object)) throw new HttpError(409, 'This computer is low on memory. Try again in a few minutes.')
    rec = made as Rec
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  const problems: string[] = []
  if (!p.plain) {
    if (p.patch) {
      const f = path.join(os.tmpdir(), `tabs-patch-${rec.id}`)
      try { fs.writeFileSync(f, Buffer.from(p.patch, 'base64')); await git(rec.cwd, ['apply', '--binary', '--whitespace=nowarn', f]) } catch (e) { problems.push(`the uncommitted edits did not apply (${errMsg(e).slice(0, 160)})`) } finally { fs.rmSync(f, { force: true }) }
    }
    try { write(rec.cwd, p.files) } catch (e) { problems.push(`some new files were not written (${errMsg(e).slice(0, 160)})`) }
  }
  const cur = sessions(ctx).get(rec.id) ?? rec
  if (h.taint) { cur.tainted = true; cur.taintSources = [...h.taint]; save(ctx, cur) } // what it read there still counts here
  if (h.events?.length) insertMoved(ctx, rec.id, h.events)
  addEvent(ctx, rec.id, { kind: 'note', text: `Continued from another computer (session ${h.id}${cloned ? ', project cloned here' : ''}): ${p.plain ? `${p.files.length} files` : `${p.bundle ? 'its unpushed commits, ' : ''}${p.patch ? 'its uncommitted edits, ' : ''}${p.files.length} new files`}${problems.length ? `. Not everything arrived: ${problems.join('; ')}` : ''}.`, from: 'system' })
  ctx.audit.log('claude_code_session_continued_here', rec.id, { from: h.from, original: h.id, files: p.files.length, cloned })
  try { const m = await resume(ctx, rec.id, h.digest, undefined, undefined, { from: 'system' }); if (m) addEvent(ctx, rec.id, { kind: 'note', text: 'Memory is low here, so the session waits: send a message to start it.', from: 'system' }) } catch (e) { addEvent(ctx, rec.id, { kind: 'note', text: `The session did not start by itself (${errMsg(e).slice(0, 160)}). Send a message to start it.`, from: 'system' }) }
  return { id: rec.id }
}

/** The linked server a target (its link id, or the id of the computer it stands for) means. */
export function targetPeer(ctx: Ctx, target: string): PeerRow {
  const p = peerById(ctx, target) ?? peerForMachine(ctx, target)
  if (!p) throw new HttpError(409, 'That computer has no Tabs server linked to this one. Link it in Settings > Models > Coding agents first.')
  return p
}

/** Why a session may not move now, or undefined. */
export function moveProblem(ctx: Ctx, s: Rec): string | undefined {
  if (s.discardedAt) return `"${s.title}" was discarded.`
  if (s.continuedOn) return `"${s.title}" was already continued elsewhere (session ${s.continuedOn.sessionId}).`
  if (s.remote || (s.machineId && !isServerMachine(ctx, s.machineId))) return 'This session runs on another computer, which owns it. Move it from there.'
  if (s.scratch) return 'A scratch session has no project to carry over.'
  if (!quiet(ctx, s)) return 'Wait until the session is idle: a running turn, a pending card or a queued message would be lost.'
  if (!fs.existsSync(s.cwd)) return 'The working folder is gone, so there is nothing to carry over.'
  return undefined
}

/** This server's half. `by`: 'owner', or 'agent' after the owner approved the card. */
export async function continueOnMachine(ctx: Ctx, id: string, o: { target: string; clone?: boolean }, by: string): Promise<{ id: string; peer: string; machine: string }> {
  const s0 = sessions(ctx).get(id)
  if (!s0) throw new HttpError(404, 'No such session')
  const bad = moveProblem(ctx, s0)
  if (bad) throw new HttpError(409, bad)
  const peer = targetPeer(ctx, o.target)
  if (liveRec(ctx, id)) await stopConfirmed(ctx, id) // an idle process ends; the record stays
  const s = sessions(ctx).get(id) ?? s0
  const repo = repoOf(ctx, s.repoId)
  const plain = repo?.vcs === 'none' || s.vcs === 'none'
  const pack = await packOf(s.cwd, plain)
  const evs = events(ctx, s.id, 0, 5000)
  const engine: CodeEngineId = s.engine ?? 'claude-code'
  const digest = await buildDigest({ src: s, evs, cwd: s.cwd, kind: 'continue', to: engine, budget: budgetFor(ctx, engine, s.model, undefined), by: { origin: by === 'agent' ? 'agent' : 'user' } })
  const body: ContinueBody = { id: s.id, from: peer.machine?.id ?? 'owner', label: repo?.label ?? path.basename(s.cwd), title: s.title, engine, ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}), digest: digest.text, pack, ...(o.clone ? { clone: true } : {}), events: carried(evs) as unknown as ContinueBody['events'], ...(s.tainted ? { taint: (s.taintSources ?? []).slice(0, 50) } : {}) }
  const send = (b: ContinueBody) => relayJson(ctx, peer, 'POST', '/api/claude-code/accept-continue', b, 600_000)
  let r = await send(body)
  if (r.status === 400 && /Not a session handover/.test(r.message)) { // an older Tabs there: it knows the short digest only
    const { events: _e, taint: _t, ...old } = body
    r = await send({ ...old, digest: (await buildDigest({ src: s, evs, cwd: s.cwd, kind: 'continue', to: engine, budget: 40_000, by: { origin: by === 'agent' ? 'agent' : 'user' } })).text.slice(0, 60_000) })
  }
  const got = r.body as { id?: string } | null
  if (!r.ok || !got?.id) throw new HttpError(r.status === 502 ? 503 : 409, `${peer.name} did not take the session (${r.message}). It stays here, unchanged.`)
  const cur = sessions(ctx).get(id) ?? s
  cur.continuedOn = { sessionId: got.id, engine, title: s.title.slice(0, 120), at: Date.now(), machine: { label: peer.name, peerId: peer.id } }
  save(ctx, cur, true)
  addEvent(ctx, id, { kind: 'note', text: `Continued on ${peer.name} (session ${got.id}). This session ended; its worktree and branch stay here.`, from: 'system' })
  ctx.audit.log('claude_code_session_continued_away', id, { to: peer.id, name: peer.name, files: pack.files.length, by })
  return { id: got.id, peer: peer.id, machine: peer.name }
}

export const machineName = (ctx: Ctx, id: string): string => machineLabel(ctx, id)
export const engineWord = (e: CodeEngineId): string => CODE_ENGINE_LABELS[e]
