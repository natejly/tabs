import os from 'node:os'
import path from 'node:path'
import type { CodeEngineId, CodeEvent } from '@boathouse/protocol'
import { z } from 'zod'
import { CODE_CONTROL_ACTIONS, CODE_ENGINE_LABELS, controlOf, type CodeStatusWait } from '@boathouse/protocol'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { WRITES_SURFACE } from '../types.js'
import { HttpError, errMsg } from '../../util.js'
import { guardQuickFile } from './quickfile.js'
import { matchRepo, resolveRepo } from './repos.js'
import { engineFor, pickEngine } from './engines.js'
import { pickSession, readIntent } from './intent.js'
import { contractFor } from './ship.js'
import { git } from './git.js'
import { ghProblem } from './gh.js'
import { measuredLine, prLine } from './facts.js'
import { create, defaultBranch, evidenceOfAsync, shipNote, repoShipsRules, REPO_RULES_WARNING, liveRec, resume, save, steer, stop } from './runner.js'
import { botGive, botTake, ownerHolds, refusalFor, visibleTo } from './control.js'
import { codeBus, events, sessions, type Rec } from './store.js'

/** The session a follow-up means, from its words (id, title, repo, branch, engine) or, with none, the one running. Scoped to the calling Bot. Several fit -> a plain question for the owner, thrown so no approval card is raised first. */
const which = (c: Pick<ToolCtx, 'ctx' | 't'>, words: unknown, o?: { live?: boolean }): Rec => {
  const r = pickSession(c.ctx, c.t.agent.id, opt(words), o)
  if ('ask' in r) throw new Error(`Not sent: ${r.ask}`)
  return r.s
}
/** A Bot's message, finish or stop on a session the owner drives: refused in plain words, thrown so no approval card is raised. */
const notDriving = (s: Rec): void => { const r = refusalFor(s); if (r) throw new Error(`Not sent: ${r.error}`) }
/** A call from a tainted turn marks the session: its Bash always asks the owner and its reports keep the parent tainted. */
const mark = (c: ToolCtx, s: Rec): void => { if (!c.turn.tainted) return; const r = liveRec(c.ctx, s.id) ?? s; r.tainted = true; r.taintSources = [...new Set([...(r.taintSources ?? []), ...c.turn.sources])]; save(c.ctx, r) }
/** Worker output is untrusted content whatever it read (we do not detect that): the turn and the chat are tainted like a web read, with 'claude-code' plus the sources of the turns that started or steered it. An outbound call here or in the next owner turn needs its card. */
const readTainted = (c: ToolCtx, s: Rec): void => { c.turn.tainted = true; for (const x of ['claude-code', ...(s.taintSources ?? [])]) (c.turn.sources.add(x), c.turn.chat?.add(x)) }
const GATED = { parentOnly: true, outboundWhenTainted: true } as const // ponytail: gated only once tainted (an always-outbound listing would card every owner start)
const opt = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const usd = (n: number): string => `$${n.toFixed(2)}`
const cost = (s: Rec): string => (s.costUsd === 0 && s.turns > 0 ? 'cost n/a' : usd(s.costUsd)) // live terminal turns carry no cost; 0 would read as free
const oneLine = (e: CodeEvent): string => {
  switch (e.kind) {
    case 'text': return `text: ${e.text.slice(0, 120)}`
    case 'tool_use': return `tool: ${e.name} ${JSON.stringify(e.input).slice(0, 100)}`
    case 'tool_result': return `${e.isError ? 'error' : 'result'}: ${e.tail.slice(0, 100)}`
    case 'result': return `turn done · ${usd(e.costUsd)} · ${e.subtype}`
    case 'status': return `state: ${e.state}`
    case 'note': return `note: ${e.text.slice(0, 120)}`
  }
}
const row = (s: Rec): string => {
  const p = s.parent
  const by = !p ? '' : p.agentId === 'owner' ? 'owner' : `${p.name ?? p.agentId}${p.sessionId ? ` (chat ${p.sessionId})` : ''}`
  const brief = s.lastBrief ? `brief: "${s.lastBrief.replace(/\s+/g, ' ').slice(0, 120)}"` : ''
  const r = s.result
  const diff = s.files.length ? ` · ${r?.filesChanged ?? s.files.length} files${r?.filesChanged !== undefined ? ` +${r.insertions ?? 0}/-${r.deletions ?? 0}` : ''}: ${s.files.slice(0, 3).map((f) => path.basename(f)).join(', ')}${s.files.length > 3 ? ', ...' : ''}` : ''
  return `${s.id} · ${s.title} · ${s.state}${ownerHolds(s) ? ' · owner drives' : ''} · ${cost(s)}${diff}${s.step ? ` · ${s.step}` : ''}${repoShipsRules(s.cwd) ? ` · ${REPO_RULES_WARNING}` : ''}${s.turnId ? ` · turn ${s.turnId}` : ''}${by || brief ? `\n  ${[by && `parent: ${by}`, brief].filter(Boolean).join(' · ')}` : ''}`
}
type Preview = { mode?: string; base?: string; why?: string }
/** What approving the start card authorises, in plain words (empty when the repo is not known yet). */
const shipSentence = (i: Record<string, unknown>): string => {
  const p = i.shipPreview as Preview | undefined
  return !p ? '' : p.mode === 'pr' ? ` It may push its own task branch (${String(i.branch)}) and open a pull request into ${p.base}. Nothing else is pushed.` : ` It works on its own task branch (${String(i.branch)}) and pushes nothing: ${p.why}.`
}
/** Starts whose card the owner approved (the loop calls `approved` only after a real approval): only those authorise the push and PR. */
const startApproved = new Set<string>()
const startKey = (i: Record<string, unknown>): string => JSON.stringify([i.repo, i.prompt, i.title, i.branch, i.worktree, i.resume, i.engine, i.model, i.effort])

const ACTIONS = ['start', 'message', 'finish', 'stop', ...CODE_CONTROL_ACTIONS] as const
type Action = (typeof ACTIONS)[number]
const actionOf = (i: Record<string, unknown>): Action => {
  const a = opt(i.action)
  if (!ACTIONS.includes(a as Action)) throw new Error(`"action" must be one of ${ACTIONS.join(', ')}`)
  return a as Action
}
/** The words the owner would say to ship it, as the session's instruction: the server's own contract (ship.ts), so the Bot cannot widen what may be pushed. */
const shipText = (s: Rec): string => `The owner says to ship it. ${s.ship && s.branch ? contractFor(s.ship, s.branch) : 'Commit what is done, then end by naming the branch and what changed.'}`

/** Deliver text to a session now, or resume it when it finished and was closed (the one gated path, as steer and resume were). */
async function deliver(c: ToolCtx, s: Rec, text: string): Promise<string> {
  mark(c, s)
  if (!liveRec(c.ctx, s.id) && (s.state === 'idle' || s.state === 'failed' || s.state === 'stopped')) {
    const r = await resume(c.ctx, s.id, text)
    if (r) return `Not resumed: free memory is ${r.freeMemoryPct}%, below 20%. Close other apps or sessions and try again; this cannot be overridden from here.`
    return `Resumed "${s.title}" with the message (it had finished and closed). The owner is notified when it ends.`
  }
  await steer(c.ctx, s.id, text, 'now')
  return `Sent to "${s.title}".`
}

/** Test seam: the poll interval and the longest wait. */
export const WAIT = { pollMs: 1000, maxSec: 600, defaultSec: 300 }
const SETTLED = new Set(['needs_you', 'ready', 'no_changes', 'failed', 'stopped', 'done']) // the four named plus the two other ways a task ends
const phaseNow = (c: ToolCtx, id: string): string | undefined => (liveRec(c.ctx, id) ?? sessions(c.ctx).get(id))?.phase

/** code_status wait: watch the sessions running now (or the one named); return their rows when any/all settle, the owner speaks, or time runs out. ponytail: 1 s poll of the stored phase; a bus subscription if it ever matters. */
async function waitFor(i: Record<string, unknown>, c: ToolCtx, w: CodeStatusWait): Promise<string> {
  const pool = opt(i.session) ? [which(c, i.session)] : visibleTo(c.ctx, c.t.agent.id)
  const watched = pool.filter((s) => !SETTLED.has(phaseNow(c, s.id) ?? s.phase ?? 'running'))
  if (!watched.length) return pool.length ? `Nothing is running; every session has settled.\n${pool.sort((a, b) => b.createdAt - a.createdAt).map(row).join('\n')}` : 'No coding sessions.'
  const sec = Math.min(Math.max(Number(i.timeoutSec) || WAIT.defaultSec, 1), WAIT.maxSec)
  const end = Date.now() + sec * 1000
  const left = (): Rec[] => watched.filter((s) => !SETTLED.has(phaseNow(c, s.id) ?? 'running'))
  let why = ''
  while (!why) {
    const n = left().length
    if (w === 'any' ? n < watched.length : n === 0) why = w === 'any' ? 'A session settled.' : 'Every session settled.'
    else if (c.signal.aborted) why = 'The owner sent a message; stopping the wait.'
    else if (Date.now() >= end) why = `Timed out after ${sec}s; ${n} still running.`
    else await new Promise<void>((r) => { const t = setTimeout(r, Math.min(WAIT.pollMs, end - Date.now())); c.signal.addEventListener('abort', () => (clearTimeout(t), r()), { once: true }) })
  }
  const rows = watched.map((s) => liveRec(c.ctx, s.id) ?? sessions(c.ctx).get(s.id) ?? s)
  rows.forEach((s) => readTainted(c, s))
  return [why, ...rows.map((s) => `${s.phase ?? s.state}: ${row(s)}`)].join('\n')
}

export const codeTools: ToolDef[] = [
  {
    name: 'code',
    parentOnly: true,
    outboundWhenTainted: true, // ponytail: gated only once tainted (an always-outbound call would card every owner start)
    taintGate: (i) => i.action !== 'stop' && i.action !== 'take' && i.action !== 'give', // stopping and moving control carry nothing out
    destructive: (i) => i._sensitive === 'takeover', // taking a session the owner drives: always one card, never waived by Skip, Act on its own or a tainted turn (same class as take_owner_tab)
    surface: (i) => (i.action === 'stop' || i.action === 'give' || (i.action === 'take' && i._sensitive !== 'takeover') ? undefined : WRITES_SURFACE),
    description: "Coding sessions on the owner's Mac, run and steered by language. Real multi-file coding work in a repo only (code changes, bug fixes, features, tests); never quick file or shell tasks (copy, move, rename, read, list, find, unzip, mkdir, delete, open a file): do those directly with host_shell or the host_* file tools. action: start (a new session in its own git worktree and task branch; the brief must be self-contained: the worker sees nothing else from this chat), message (tell a running session something, or continue a finished one), finish (the owner said to ship it: it commits, pushes its task branch and opens the pull request when that is allowed), stop (its worktree and commits stay), take and give (control: the owner may take any session over in its tab, and while they drive it message, finish and stop from you are refused; you give a session to the owner, and take it back only when they ask, which needs their one approval). repo: a name or absolute folder path taken from what the owner said (omit for the one used last); a new folder gets one Allow card in the chat. engine, model and effort are the owner's own words ('codex', 'opus', 'think harder'): pass them as said; an unknown word falls back to the default and the result says so. session: omit it for the one running session; if several fit the tool lists them, then ask the owner in plain words. Sessions run in the background and open in their own tab; the owner is told the result, with measured facts, directly. The owner approves risky steps on approval cards.",
    properties: {
      action: { type: 'string', enum: [...ACTIONS], description: 'start | message | finish | stop | take | give' },
      prompt: S('start: the brief. message: what to tell the session'),
      repo: S('start: repo name, or an absolute folder path (omit for the repo used last)'),
      title: S('start: short title (default: first line of the brief)'),
      engine: S("start: the coding engine in the owner's words, e.g. codex, opencode, claude (default: the Bot's setting)"),
      model: S("start: the model in the owner's words, e.g. opus, sonnet, a model id (default: the engine's own)"),
      effort: S("start: how hard to think, in the owner's words, e.g. quick, think harder, max"),
      worktree: S("start: 'new' (default: a new worktree off the repo's base branch), 'none' (the repo checkout itself) or the path of an existing worktree"),
      resume: S('start: resume an existing Claude Code session id (a terminal run); use with worktree set to its folder'),
      session: S('message, finish, stop, take, give: the session id, or words from its title, repo or engine (omit for the one running session)'),
    },
    required: ['action'],
    // The card must say what the owner's approval authorises: fix the branch name now and resolve whether it may open a PR. Anything unclear is refused here, before a card.
    async prepare(i, c) {
      const act = actionOf(i)
      const { _sensitive: _never, ...clean } = i // the model never supplies the takeover class
      if (act === 'message' || act === 'finish') {
        const s = which(c, i.session)
        notDriving(s)
        if (act === 'message') str(i.prompt, 'prompt')
        return { ...clean, session: s.id, about: `"${s.title}" in ${s.repoId}` }
      }
      if (act === 'stop') { const s = pickSession(c.ctx, c.t.agent.id, opt(i.session), { live: true }); if ('s' in s) notDriving(s.s); return clean }
      if (act === 'take' || act === 'give') {
        const s = which(c, i.session)
        return { ...clean, session: s.id, about: `"${s.title}" in ${s.repoId}`, ...(act === 'take' && ownerHolds(s) ? { _sensitive: 'takeover' } : {}) }
      }
      const g = guardQuickFile(i)
      const { shipPreview: _drop, ...q } = g // a preview from the model is never trusted
      const r0 = await resolveRepo(c.ctx, c.t.agent.id, opt(q.repo))
      if ('ask' in r0) throw new Error(`Not started: ${r0.ask}`)
      let dflt: ReturnType<typeof pickEngine> = 'claude-code'
      try { dflt = pickEngine(c.ctx, c.t.agent.id) } catch (e) { if (!opt(q.engine)) throw new Error(`Not started: ${errMsg(e)}`) }
      const it = readIntent({ engine: opt(q.engine), model: opt(q.model), effort: opt(q.effort) }, dflt)
      const eng = it.engine ?? dflt
      if (it.engine && it.engine !== 'claude-code') { // asked for by name: it must really be there, never silently swapped for another engine
        const e = engineFor({ engine: it.engine })
        try { if (!e) throw new HttpError(409, `${CODE_ENGINE_LABELS[it.engine]} is not available`); e.admit(c.ctx) } catch (x) { throw new Error(`Not started: ${errMsg(x)} Ask the owner whether to use ${CODE_ENGINE_LABELS[dflt]} instead.`) }
      }
      const { engine: _e, model: _m, effort: _f, ...rest } = q
      const mapped = { ...rest, engine: eng, ...(it.model ? { model: it.model } : {}), ...(it.effort ? { effort: it.effort } : {}), ...(it.notes.length ? { notes: it.notes.join(' ') } : {}) }
      const repo = 'repo' in r0 ? r0.repo : undefined
      const w = opt(q.worktree)
      if (!repo || opt(q.resume) || (w && w !== 'new')) return mapped
      const branch = defaultBranch(opt(q.title) ?? String(q.prompt ?? '').trim().split('\n')[0]!.slice(0, 60))
      const why = await git(repo.path, ['remote', 'get-url', 'origin']).then(() => ghProblem(), () => 'There is no origin remote')
      return { ...mapped, branch, shipPreview: why ? { mode: 'branch', why } : { mode: 'pr', base: `origin/${repo.base.replace(/^origin\//, '')}` } }
    },
    summary: (i, x) => {
      const act = actionOf(i)
      if (act === 'stop') return `Stop coding session ${String(i.session ?? '')}`.trim()
      if (act === 'take') return `Take over coding session ${String(i.about ?? i.session)} from the owner, who is driving it`
      if (act === 'give') return `Give coding session ${String(i.about ?? i.session)} to the owner`
      if (act === 'message') return `Message coding session ${String(i.about ?? i.session)}`
      if (act === 'finish') return `Finish coding session ${String(i.about ?? i.session)}: commit, push its task branch and open the pull request when allowed`
      const label = CODE_ENGINE_LABELS[(i.engine as keyof typeof CODE_ENGINE_LABELS) ?? 'claude-code'] ?? 'Claude Code'
      return `Start ${label} in ${String(i.repo ?? 'the last repo')}: ${String(i.title ?? i.prompt ?? '').slice(0, 80)}.${shipSentence(i)}${x && repoShipsRules(matchRepo(x.ctx, opt(i.repo))?.path ?? '') ? ` ${REPO_RULES_WARNING}.` : ''}`
    },
    detail: (i) => { const { shipPreview: _p, action, ...rest } = i; return action === 'start' ? `${shipSentence(i).trim()}\n\n${JSON.stringify(rest, null, 2)}`.trim() : String(i.prompt ?? '') },
    approved(i) { if (i.action === 'start') { startApproved.add(startKey(i)); if (startApproved.size > 50) startApproved.delete(startApproved.values().next().value!) } },
    async run(i, c) {
      const act = actionOf(i)
      if (act === 'take' || act === 'give') {
        const s = which(c, i.session)
        if (act === 'give') {
          if (ownerHolds(s)) return `The owner is already driving "${s.title}"; there is nothing to give.`
          botGive(c.ctx, s)
          return `Gave "${s.title}" to the owner. They drive it now: message, finish and stop from you are refused until they hand it back.`
        }
        if (!ownerHolds(s)) {
          if (controlOf(s).botId === c.t.agent.id) return `You already drive "${s.title}".`
          botTake(c.ctx, s, c.t.agent.id) // another Bot holds it: no owner involved, so no card
          return `You drive "${s.title}" now.`
        }
        if (i._sensitive !== 'takeover') return `Not taken: the owner took "${s.title}" over just now, and taking it needs their approval. Ask again to raise the approval card.`
        botTake(c.ctx, s, c.t.agent.id)
        return `You drive "${s.title}" now. The owner can take it back from its tab.`
      }
      if (act === 'stop') {
        const s = which(c, i.session, { live: true })
        notDriving(s)
        await stop(c.ctx, s.id)
        return `Stopped "${s.title}".`
      }
      if (act === 'message') { const s = which(c, i.session); notDriving(s); return deliver(c, s, str(i.prompt, 'prompt')) }
      if (act === 'finish') {
        const s = which(c, i.session)
        notDriving(s)
        if (s.result?.pr?.state === 'open') return `"${s.title}" already has an open pull request: ${s.result.pr.url}. Nothing more to do; the owner reviews and merges it.`
        const out = await deliver(c, s, shipText(s))
        return `${out} ${s.ship?.mode === 'pr' ? 'It will push its task branch and open the pull request; the owner approves any push the start did not already cover.' : `Nothing will be pushed: ${s.ship?.why ?? 'pushing is not possible here'}.`} Do not claim a push or pull request until code_status says so.`
      }
      const resume = opt(i.resume)
      if (resume && !z.string().uuid().safeParse(resume).success) throw new Error('resume must be a session id (a UUID)')
      const prompt = str(i.prompt, 'prompt')
      const engine = opt(i.engine) as CodeEngineId | undefined // already mapped by prepare; a direct call (owner click, test) is read the same way
      const brief = { prompt, title: opt(i.title), worktree: opt(i.worktree), branch: opt(i.branch), model: opt(i.model), effort: opt(i.effort) as Rec['effort'], engine, resume }
      const r = await resolveRepo(c.ctx, c.t.agent.id, opt(i.repo))
      if ('ask' in r) return `Not started: ${r.ask}`
      if ('unapproved' in r) {
        const { path: p, label } = r.unapproved
        const home = os.homedir()
        const shown = p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p
        const question = `Let ${c.t.agent.name} work in ${label}?`
        const posted = c.widget('claude-code.allow_repo', { brief, path: p, shown, label, question }, `${question} ${shown}`)
        if (!posted) return `Not started: ${label} is not an approved repo and no card could be shown. Ask the owner to add it in the Claude Code app.`
        return `Waiting for the owner: an Allow card for ${label} is in the chat, and the session starts when they tap Allow. Do not retry or ask again.`
      }
      const repo = r.repo
      const authorised = startApproved.delete(startKey(i)) && (i.shipPreview as Preview | undefined)?.mode === 'pr'
      const s = await create(c.ctx, { agentId: c.t.agent.id, source: c.source, repoId: repo.id, ...brief, authorised, origin: 'agent', tainted: c.turn.tainted || undefined, taintSources: c.turn.tainted ? [...c.turn.sources] : undefined, parent: { agentId: c.t.agent.id, name: c.t.agent.name, sessionId: c.t.tSessionId || c.t.agent.currentSessionId } })
      if ('needsConfirmation' in s) return `Not started: free memory is ${s.freeMemoryPct}%, below 20%. Close other apps or sessions and try again; this cannot be overridden from here.`
      return `Started session ${s.id} (${s.state}) in ${s.cwd}${s.branch ? ` on branch ${s.branch}` : ''}${s.engine ? ` on ${CODE_ENGINE_LABELS[s.engine]}` : ''}. ${typeof i.notes === 'string' ? `${i.notes} ` : ''}${s.ship ? `${shipNote(s.ship)} ` : ''}When it ends the owner is notified directly with measured facts and you are not woken: do not promise to report back and do not poll. Use code_status only when the owner asks.`
    },
  },
  {
    name: 'code_status',
    readOnly: true,
    poll: true,
    description: "How the coding sessions are going. wait 'any' or 'all' blocks (up to timeoutSec, at most 600) until one or every session that is running right now reaches needs_you, ready, failed or done, so you do not poll; with no session running it returns at once. Without a session: this Bot's sessions, each as id · title · state · cost · step, then who started it and the last brief. With one (an id, or words from its title or repo): its details, last message, files, measured result (phase, commits, pull request) and recent activity.",
    properties: {
      session: S('Session id, or words from its title, repo or engine (optional)'),
      wait: { type: 'string', enum: ['any', 'all'], description: 'Block until any one / all running sessions settle (optional)' },
      timeoutSec: { type: 'number', description: `With wait: give up after this many seconds (default 300, at most ${WAIT.maxSec})` },
    },
    required: [],
    summary: (i) => (i.session ? `Check coding session ${String(i.session)}` : 'List coding sessions'),
    async run(i, c) {
      const w = opt(i.wait) as CodeStatusWait | undefined
      if (w && w !== 'any' && w !== 'all') throw new Error('"wait" must be any or all')
      if (w) return waitFor(i, c, w)
      if (!opt(i.session)) {
        const all = visibleTo(c.ctx, c.t.agent.id)
        all.forEach((s) => readTainted(c, s)) // each row carries the worker's step text
        return all.sort((a, b) => b.createdAt - a.createdAt).map(row).join('\n') || 'No coding sessions.'
      }
      const s = which(c, i.session)
      readTainted(c, s) // the whole final text (16 KB) is worker output
      const recent = events(c.ctx, s.id, 0, 5000).slice(-20).map(oneLine)
      return [
        row(s), `Repo: ${s.repoId} · ${s.cwd}${s.branch ? ` · ${s.branch}` : ''} · turns ${s.turns} · live ${s.live}`,
        ...(s.error ? [`Error: ${s.error}`] : []),
        `Files (${s.files.length}): ${s.files.slice(0, 30).join(', ') || 'none'}`, `Last message: ${s.lastText ?? '(none yet)'}`,
        ...(s.phase ? [`Phase: ${s.phase}`] : []), ...(s.result ? [measuredLine(s.result), ...[prLine(s.result)].filter((x): x is string => !!x)] : []),
        ...(s.state === 'idle' || s.state === 'failed' || s.state === 'stopped' ? [await evidenceOfAsync(s)] : []),
        'Recent activity:', ...recent,
      ].join('\n')
    },
  },
]
