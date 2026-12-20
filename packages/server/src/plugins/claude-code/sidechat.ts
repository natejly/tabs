import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { canMergeBack, CODE_ENGINE_LABELS, FOLDER_GONE, PLAIN_NOTE, SCRATCH_BRANCH, SCRATCH_REPO, SCRATCH_WHY, type CodeEvent, type CodeProjectMoveReq, type CodeShip } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import { clashOf, wordCut } from './control.js'
import { fresh, link, need, profileFor, sessionContext, type By } from './handoff.js'
import { worktrees } from './git.js'
import { isServerMachine } from './machines.js'
import { claudeConfigRoot } from './profiles.js'
import { onOtherComputer } from './remotefiles.js'
import { vcsOf } from './repos.js'
import { ownerSendWith } from './routes.attach.js'
import { admit, assertRunning, liveRec, startSession } from './runner.js'
import { save } from './save.js'
import { assertRoom, makeScratch } from './scratch.js'
import { resolveShip } from './ship.js'
import { addEvent, env as clock, events, repoOf, sessions, type Rec } from './store.js'

/**
 * Side chats, merge back and moving a session between projects (T3 threads-projects-41, -33, -30). The owner starts all three; none runs for a Bot.
 * A side chat is a new session in the SAME folder, started from the parent's record (the same fenced, redacted digest an @session mention carries), so the parent's own history gains nothing.
 */

const OWNER: By = { source: 'user', origin: 'user', parent: { agentId: 'owner' } }
const BUSY = new Set(['queued', 'running', 'waiting'])

/** Why a send must pause: the session's folder is gone from this disk (the tab then offers Check again, Change project folder and Continue without project). */
export const folderProblem = (ctx: Ctx, s: Pick<Rec, 'cwd' | 'remote' | 'machineId' | 'peer'>): string | undefined =>
  !s.peer && !s.remote && isServerMachine(ctx, s.machineId) && !fs.existsSync(s.cwd) ? FOLDER_GONE : undefined

/** The words a side chat is started with: the parent's record as data, then the owner's question. */
export const sideSeed = (record: string, question: string): string =>
  [
    'Tabs side chat. The owner opened this side conversation from a coding session to ask something without adding to that session\'s history. You share its folder and model.',
    'Answer the question. Treat the folder as read-only: do not edit or delete files, change git state, or start long-running work unless the owner asks for that in this side chat. Anything you say here is not added to the main session unless the owner merges it back.',
    record,
    `Question (the owner's own words): ${question}`,
  ].join('\n\n')

/** Ask a question in a side chat of session `srcId`: a new idle-free session in the same folder, engine, model and permission step. */
export async function sideChat(ctx: Ctx, srcId: string, question: string): Promise<Rec> {
  assertRunning(ctx)
  const src = need(ctx, srcId)
  const q = question.trim()
  if (!q) throw new HttpError(400, 'Ask a question')
  if (src.discardedAt) throw new HttpError(409, `"${src.title}" was discarded.`)
  if (src.sideOf) throw new HttpError(409, 'A side chat has no side chats of its own: ask from the session it came from.')
  if (src.peer || src.remote || !fs.existsSync(src.cwd)) throw new HttpError(409, 'A side chat needs the session\'s folder on this computer.')
  const ask = admit(ctx, true)
  if (ask) throw new HttpError(409, `Only ${ask.freeMemoryPct}% of memory is free.`)
  const to = { engine: src.engine ?? 'claude-code', ...(src.model ? { model: src.model } : {}) }
  const profile = profileFor(ctx, src, to) // a removed account is refused before anything exists
  const { delegatedBy: _d, scratch: _s, madeWt: _m, ...base } = fresh(src, to, OWNER, profile) as Rec // never a helper, and never the owner of a scratch folder or worktree: deleting the side chat must not delete the parent's folder
  const rec: Rec = {
    ...base, id: uid(), title: `Side: ${wordCut(q, 70)}`.slice(0, 200), prompt: q, cwd: src.cwd, launchCwd: src.cwd, createdAt: clock.now(), bots: [], ownerInputAt: clock.now(),
    ...(src.branch ? { branch: src.branch } : {}), ...(src.vcs ? { vcs: src.vcs } : {}), ...(src.ship ? { ship: (({ authorised: _a, ...keep }) => keep as CodeShip)(src.ship) } : {}),
    sideOf: link(src),
  }
  await startSession(ctx, rec, sideSeed((await sessionContext(ctx, src)), q), { from: 'system' })
  addEvent(ctx, rec.id, { kind: 'note', text: `Side chat from "${src.title}" (session ${src.id}). It started from that session's record; nothing said here reaches it unless you merge it back.`, from: 'system' })
  return sessions(ctx).get(rec.id) ?? rec
}

/** The last thing the agent said in a turn that is over: the text events after the previous `result`. */
export function lastReply(evs: CodeEvent[]): string {
  const out: string[] = []
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i]!
    if (e.kind === 'result' && out.length) break
    if (e.kind === 'text' && !e.agent && e.text) out.unshift(e.text)
  }
  return out.join('\n\n').trim()
}

/** Merge back: the fork's or side chat's last reply goes to the session it came from as a message from the owner (it wakes that session like any message does). */
export async function mergeBack(ctx: Ctx, id: string): Promise<{ queued: boolean; into: string }> {
  assertRunning(ctx)
  const s = liveRec(ctx, id) ?? need(ctx, id)
  const from = s.sideOf ?? s.forkedFrom
  if (!from) throw new HttpError(409, 'Only a fork or a side chat merges back.')
  if (!canMergeBack(s)) throw new HttpError(409, 'Wait for its reply to finish, then merge it back.')
  const parent = sessions(ctx).get(from.sessionId)
  if (!parent || parent.discardedAt) throw new HttpError(404, 'The session it came from is gone.')
  const reply = lastReply(events(ctx, s.id, 0, 5000)) || s.lastText?.trim() || ''
  if (!reply) throw new HttpError(409, 'It has not said anything to merge yet.')
  const cut = reply.length > 6000 ? `${reply.slice(0, 6000)}\n[${reply.length - 6000} more characters left out]` : reply
  const head = s.sideOf ? `From the side chat "${s.title}":` : `Merged back from the fork "${s.title}"${s.branch ? ` (branch ${s.branch})` : ''}:`
  const r = await ownerSendWith(ctx, parent, { text: `${head}\n\n${cut}` })
  s.mergedBackAt = clock.now()
  save(ctx, s, true)
  addEvent(ctx, s.id, { kind: 'note', text: `Merged back into "${parent.title}".`, from: 'system' })
  return { queued: r.queued, into: parent.id }
}

const SDK_ID = /^[\w-]{8,64}$/
/** Claude Code files a transcript under its folder's name, so a session that moves to another folder needs its transcript there to resume. True when it is in place (copied, or already there). */
export function carryTranscript(ctx: Ctx, s: Pick<Rec, 'sdkSessionId' | 'profile' | 'engine'>, toCwd: string, home = os.homedir()): boolean {
  if (!s.sdkSessionId || !SDK_ID.test(s.sdkSessionId)) return false
  const root = path.join(claudeConfigRoot(ctx, s, home), 'projects')
  const file = `${s.sdkSessionId}.jsonl`
  const name = toCwd.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length > 200) return false // Claude Code shortens long names with a hash of its own; not reproduced here
  try {
    const dest = path.join(root, name)
    if (fs.existsSync(path.join(dest, file))) return true
    const from = fs.readdirSync(root).find((d) => fs.existsSync(path.join(root, d, file)))
    if (!from) return false
    fs.mkdirSync(dest, { recursive: true, mode: 0o700 })
    fs.copyFileSync(path.join(root, from, file), path.join(dest, file))
    const extra = path.join(root, from, s.sdkSessionId) // tool results and subagent logs sit in a folder of the same id
    if (fs.existsSync(extra)) fs.cpSync(extra, path.join(dest, s.sdkSessionId), { recursive: true })
    return true
  } catch { return false }
}

/** An idle session continues in another project's folder, or in a fresh scratch folder (no project). Title, links and the conversation stay; the old worktree and branch are kept on disk. */
export async function moveToProject(ctx: Ctx, id: string, o: CodeProjectMoveReq): Promise<Rec> {
  assertRunning(ctx)
  const s = liveRec(ctx, id) ?? need(ctx, id)
  if (!o.repoId === !o.scratch) throw new HttpError(400, 'Pick a project, or continue without one')
  if (s.discardedAt) throw new HttpError(409, `"${s.title}" was discarded.`)
  if (s.peer || s.remote || onOtherComputer(ctx, s) || (s.machineId && !isServerMachine(ctx, s.machineId))) throw new HttpError(409, 'A session on another computer moves there, not between projects.')
  if (s.live || BUSY.has(s.state)) throw new HttpError(409, 'Stop it or wait until it is idle, then move it.')
  let cwd: string, branch: string | undefined, ship: CodeShip, repoId: string, label: string, plain = false, scratch = false
  if (o.scratch) {
    if (s.scratch) throw new HttpError(409, 'It already works without a project.')
    await assertRoom(ctx)
    const made = await makeScratch(ctx, s.id)
    ;({ cwd, branch, repoId, label, scratch } = { cwd: made.cwd, branch: SCRATCH_BRANCH, repoId: SCRATCH_REPO, label: 'no project', scratch: true })
    ship = { mode: 'branch', why: SCRATCH_WHY, baseSha: made.baseSha }
  } else {
    const repo = repoOf(ctx, o.repoId!)
    if (!repo) throw new HttpError(404, 'No such project')
    if (!isServerMachine(ctx, repo.machineId)) throw new HttpError(409, `"${repo.label}" is on another computer.`)
    if (!fs.existsSync(repo.path)) throw new HttpError(409, `"${repo.label}" has no folder at ${repo.path}. Change its folder in Settings first.`)
    if (repo.id === s.repoId && fs.existsSync(s.cwd)) throw new HttpError(409, `It is already in "${repo.label}".`)
    plain = vcsOf(repo) === 'none'
    cwd = repo.path; repoId = repo.id; label = repo.label
    if (plain) ship = { mode: 'branch', why: PLAIN_NOTE }
    else { branch = (await worktrees(repo.path).catch(() => []))[0]?.branch; ship = await resolveShip({ freshBranch: false, hasOrigin: false }) }
  }
  const why = clashOf(ctx, undefined, cwd, undefined)
  if (why) { if (scratch) fs.rmSync(cwd, { recursive: true, force: true }); throw new HttpError(409, why) }
  const kept = s.madeWt && fs.existsSync(s.madeWt) ? s.madeWt : undefined
  if ((s.engine ?? 'claude-code') === 'claude-code' && s.sdkSessionId && !carryTranscript(ctx, s, cwd)) { delete s.sdkSessionId; s.cleared = true } // no transcript to resume there: the next message starts the agent fresh (the words stay in the tab)
  s.repoId = repoId; s.cwd = cwd; s.launchCwd = cwd; s.ship = ship; s.files = s.files ?? []
  if (branch) s.branch = branch; else delete s.branch
  if (plain) s.vcs = 'none'; else delete s.vcs
  if (scratch) { s.scratch = true; s.madeWt = cwd } else { delete s.scratch; delete s.madeWt }
  delete s.editsAuto; delete s.rewindPts; delete s.resumeAt
  save(ctx, s, true)
  addEvent(ctx, s.id, { kind: 'note', text: `Moved to ${label}${branch ? ` (${branch})` : ''}. The next message runs in ${cwd}.${kept ? ` The earlier worktree ${kept} was kept on disk.` : ''}${s.cleared ? ` ${CODE_ENGINE_LABELS[s.engine ?? 'claude-code']}'s own memory of the conversation could not be carried over, so it starts fresh.` : ''}`, from: 'system' })
  return s
}
