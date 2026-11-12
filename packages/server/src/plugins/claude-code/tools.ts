import path from 'node:path'
import type { CodeEvent } from '@boathouse/protocol'
import { z } from 'zod'
import { eventLine, quoted } from '../../eventline.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { HttpError } from '../../util.js'
import { guardQuickFile } from './quickfile.js'
import { addRepo, matchRepo, pickChoices } from './repos.js'
import { git } from './git.js'
import { ghProblem } from './gh.js'
import { measuredLine, prLine } from './facts.js'
import { create, defaultBranch, evidenceOfAsync, shipNote, repoShipsRules, REPO_RULES_WARNING, liveRec, resume, save, steer, stop } from './runner.js'
import { events, sessions, type Rec } from './store.js'

/** Scoped to the calling Bot, like meetings. */
const own = (c: ToolCtx, id: unknown): Rec => {
  const s = sessions(c.ctx).get(str(id, 'id'))
  if (!s || s.agentId !== c.t.agent.id) throw new Error('No such session')
  return s
}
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
  return `${s.id} · ${s.title} · ${s.state} · ${cost(s)}${s.step ? ` · ${s.step}` : ''}${repoShipsRules(s.cwd) ? ` · ${REPO_RULES_WARNING}` : ''}${s.turnId ? ` · turn ${s.turnId}` : ''}${by || brief ? `\n  ${[by && `parent: ${by}`, brief].filter(Boolean).join(' · ')}` : ''}`
}
type Preview = { mode?: string; base?: string; why?: string }
/** What approving the start card authorises, in plain words (empty when the repo is not known yet). */
const shipSentence = (i: Record<string, unknown>): string => {
  const p = i.shipPreview as Preview | undefined
  return !p ? '' : p.mode === 'pr' ? ` It may push its own task branch (${String(i.branch)}) and open a pull request into ${p.base}. Nothing else is pushed.` : ` It works on its own task branch (${String(i.branch)}) and pushes nothing: ${p.why}.`
}
/** Starts whose card the owner approved (the loop calls `approved` only after a real approval): only those authorise the push and PR. */
const startApproved = new Set<string>()
const startKey = (i: Record<string, unknown>): string => JSON.stringify([i.repo, i.prompt, i.title, i.branch, i.worktree, i.resume])

export const codeTools: ToolDef[] = [
  {
    name: 'claude_code_start',
    ...GATED,
    description: "Real multi-file coding work in a repo (code changes, bug fixes, features, tests). Never for quick file or shell tasks (copy, move, rename, read, list, find, unzip, mkdir, delete, open a file): do those directly with host_shell or the host_* file tools. Start a Claude Code session on the owner's Mac in a repo: a configured one by id or label, or any git repo by absolute path. The brief must be self-contained: the worker sees nothing else from this chat. It runs in its own new git worktree and task branch by default, and the server adds the pull-request instructions itself. Sessions run in the background; the owner is told the result, with measured facts, directly. The owner approves risky steps on the approval card. If repo is missing or not a known id/label (and not an absolute git repo path), the owner gets a 'Choose repo' card to pick the folder and the session starts when they do.",
    properties: {
      repo: S('Repo id or label (optional; omit to let the owner choose the folder)'),
      prompt: S('The brief for the session'),
      title: S('Short title (default: first line of the brief)'),
      worktree: S("'new' (default: a new worktree off the repo's base branch), 'none' (the repo checkout itself) or the path of an existing worktree"),
      branch: S("Branch/worktree name for 'new' (default: from the title)"),
      model: S('Model id (default: the configured one)'),
      resume: S('Resume an existing Claude Code session id (a terminal run); use with worktree set to its folder'),
    },
    required: ['prompt'],
    // The card must say what the owner's approval authorises: fix the branch name now and resolve whether it may open a PR.
    async prepare(i, c) {
      const g = guardQuickFile(i)
      const { shipPreview: _drop, ...q } = g // a preview from the model is never trusted
      const repo = matchRepo(c.ctx, opt(q.repo))
      const w = opt(q.worktree)
      if (!repo || opt(q.resume) || (w && w !== 'new')) return 'shipPreview' in g ? q : g
      const branch = opt(q.branch) ?? defaultBranch(opt(q.title) ?? String(q.prompt ?? '').trim().split('\n')[0]!.slice(0, 60))
      const why = await git(repo.path, ['remote', 'get-url', 'origin']).then(() => ghProblem(), () => 'There is no origin remote')
      return { ...q, branch, shipPreview: why ? { mode: 'branch', why } : { mode: 'pr', base: `origin/${repo.base.replace(/^origin\//, '')}` } }
    },
    write: true,
    summary: (i, x) => `Start Claude Code in ${String(i.repo ?? 'a repo the owner picks')}: ${String(i.title ?? i.prompt ?? '').slice(0, 80)}.${shipSentence(i)}${x && repoShipsRules(matchRepo(x.ctx, opt(i.repo))?.path ?? '') ? ` ${REPO_RULES_WARNING}.` : ''}`,
    detail: (i) => { const { shipPreview: _p, ...rest } = i; return `${shipSentence(i).trim()}\n\n${JSON.stringify(rest, null, 2)}`.trim() },
    approved(i) { startApproved.add(startKey(i)); if (startApproved.size > 50) startApproved.delete(startApproved.values().next().value!) },
    async run(i, c) {
      const resume = opt(i.resume)
      if (resume && !z.string().uuid().safeParse(resume).success) throw new Error('resume must be a session id (a UUID)')
      const prompt = str(i.prompt, 'prompt')
      const brief = { prompt, title: opt(i.title), worktree: opt(i.worktree), branch: opt(i.branch), model: opt(i.model), resume }
      const asked0 = opt(i.repo)
      // Any absolute git repo path is allowed (the approval card already gated this call); addRepo validates it and registers it so the session has a repo record.
      const repo = matchRepo(c.ctx, asked0) ?? (asked0 && path.isAbsolute(asked0) ? (await addRepo(c.ctx, asked0)).repo : undefined)
      if (!repo) {
        const asked = opt(i.repo)
        const choices = await pickChoices(c.ctx)
        const posted = c.widget('claude-code.pick_repo', { brief, ...(asked ? { asked } : {}), choices }, `Choose the repo folder for "${(brief.title ?? prompt).slice(0, 80)}": ${choices.map((x) => x.label).join(' / ') || 'Choose folder'}`)
        if (!posted) return 'Not started: no repo is configured for this request and no card could be shown. Ask the owner to open the Claude Code app and add a repo folder.'
        return "Waiting for the owner to choose which repo folder to use: a 'Choose repo' card is in the chat. The session starts as soon as they pick one. Do not retry or ask again."
      }
      const authorised = startApproved.delete(startKey(i)) && (i.shipPreview as Preview | undefined)?.mode === 'pr'
      const s = await create(c.ctx, { agentId: c.t.agent.id, source: c.source, repoId: repo.id, ...brief, authorised, origin: 'agent', tainted: c.turn.tainted || undefined, taintSources: c.turn.tainted ? [...c.turn.sources] : undefined, parent: { agentId: c.t.agent.id, name: c.t.agent.name, sessionId: c.t.tSessionId || c.t.agent.currentSessionId } })
      if ('needsConfirmation' in s) return `Not started: free memory is ${s.freeMemoryPct}%, below 20%. Close other apps or sessions and try again; this cannot be overridden from here.`
      eventLine(c.ctx, c.t.tAgentId || c.t.agent.id, c.t.tSessionId || c.t.agent.currentSessionId, `Started coding ${quoted(s.title)}`, { kind: 'code', id: s.id })
      return `Started session ${s.id} (${s.state}) in ${s.cwd}${s.branch ? ` on branch ${s.branch}` : ''}. ${s.ship ? `${shipNote(s.ship)} ` : ''}When it ends the owner is notified directly with measured facts and you are not woken: do not promise to report back and do not poll. Use claude_code_status only when the owner asks.`
    },
  },
  {
    name: 'claude_code_status',
    readOnly: true,
    poll: true,
    description: "The worker tree. Without an id: this Bot's Claude Code sessions, each as id · title · state · cost · step · turn id, then who started it and the last brief it was given. With an id: that session's details, last message, files, measured result (phase, commits, pull request) and recent activity. Use the turn id as expectedTurnId when steering.",
    properties: { id: S('Session id (optional)') },
    required: [],
    summary: (i) => (i.id ? `Check coding session ${String(i.id)}` : 'List coding sessions'),
    async run(i, c) {
      if (typeof i.id !== 'string' || !i.id) {
        const all = sessions(c.ctx).list(c.t.agent.id)
        all.forEach((s) => readTainted(c, s)) // each row carries the worker's step text
        return all.sort((a, b) => b.createdAt - a.createdAt).map(row).join('\n') || 'No coding sessions.'
      }
      const s = own(c, i.id)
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
  {
    name: 'claude_code_steer',
    ...GATED,
    description: 'Send an instruction to a live Claude Code session, delivered now (mid-turn, or it wakes an idle one into a new turn). A session that finished and was closed is resumed with your message. Pass expectedTurnId from claude_code_status so you do not steer a turn that already ended.',
    properties: { id: S('Session id'), text: S('What to tell the session'), expectedTurnId: S('Turn id from claude_code_status; rejected if the session has moved on') },
    required: ['id', 'text'],
    write: true,
    summary: (i) => `Steer coding session ${String(i.id)}`,
    detail: (i) => String(i.text ?? ''),
    async run(i, c) {
      const s = own(c, i.id)
      mark(c, s)
      if (!liveRec(c.ctx, s.id) && (s.state === 'idle' || s.state === 'failed' || s.state === 'stopped')) { // closed after its turn: the same gated resume path
        const want = opt(i.expectedTurnId)
        if (want && want !== s.turnId) throw new HttpError(409, `Stale turn: expected ${want} but the session is on turn ${s.turnId ?? '(none)'}; check claude_code_status and retry`)
        const r = await resume(c.ctx, s.id, str(i.text, 'text'))
        if (r) return `Not resumed: free memory is ${r.freeMemoryPct}%, below 20%. Close other apps or sessions and try again; this cannot be overridden from here.`
        return `Resumed "${s.title}" with your message (it had finished and closed).`
      }
      await steer(c.ctx, s.id, str(i.text, 'text'), 'now', undefined, opt(i.expectedTurnId))
      return `Sent to "${s.title}".`
    },
  },
  {
    name: 'claude_code_resume',
    ...GATED,
    description: 'Start a new turn on a stopped or closed Claude Code session (optionally with a new prompt). On a session that is still live (even idle, waiting for input) a prompt is delivered to it as a new turn.',
    properties: { id: S('Session id'), prompt: S('What to do next (default: continue)') },
    required: ['id'],
    write: true,
    summary: (i) => `Resume coding session ${String(i.id)}`,
    async run(i, c) {
      const s = own(c, i.id)
      mark(c, s)
      if (liveRec(c.ctx, s.id)) { // status says idle while resume used to refuse: deliver instead (same gate as steer)
        const p = opt(i.prompt)
        if (!p) return `"${s.title}" is already live (${s.state}). Use claude_code_steer to send it work.`
        await steer(c.ctx, s.id, p, 'now')
        return `Sent to live session "${s.title}" as a new turn. The owner is notified when it ends.`
      }
      const r = await resume(c.ctx, s.id, opt(i.prompt))
      if (r) return `Not resumed: free memory is ${r.freeMemoryPct}%, below 20%. Close other apps or sessions and try again; this cannot be overridden from here.`
      return `Resumed "${s.title}". The owner is notified when it ends.`
    },
  },
  {
    name: 'claude_code_stop',
    description: 'Stop a Claude Code session (its worktree and commits stay; the owner can resume it).',
    properties: { id: S('Session id') },
    required: ['id'],
    summary: (i) => `Stop coding session ${String(i.id)}`,
    async run(i, c) {
      const s = own(c, i.id)
      await stop(c.ctx, s.id)
      return `Stopped "${s.title}".`
    },
  },
]
