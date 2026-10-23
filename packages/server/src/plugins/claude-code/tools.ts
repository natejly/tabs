import type { CodeEvent } from '@grokbot/protocol'
import { z } from 'zod'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { enqueue } from './merge.js'
import { matchRepo, pickChoices } from './repos.js'
import { create, steer, stop } from './runner.js'
import { events, sessions, type Rec } from './store.js'

/** Scoped to the calling Bot, like meetings. */
const own = (c: ToolCtx, id: unknown): Rec => {
  const s = sessions(c.ctx).get(str(id, 'id'))
  if (!s || s.agentId !== c.t.agent.id) throw new Error('No such session')
  return s
}
const opt = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const usd = (n: number): string => `$${n.toFixed(2)}`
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
const row = (s: Rec): string => `${s.id} · ${s.title} · ${s.state} · ${usd(s.costUsd)}${s.step ? ` · ${s.step}` : ''}`

export const codeTools: ToolDef[] = [
  {
    name: 'claude_code_start',
    description: "Start a Claude Code session on the owner's Mac in a configured repo. Give a clear brief. It runs in its own new git worktree by default. The owner sees a card in this chat and approves the session's risky steps. If repo is missing or not configured, the owner gets a 'Choose repo' card to pick the folder and the session starts when they do; you cannot add repos yourself.",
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
    write: true,
    summary: (i) => `Start Claude Code in ${String(i.repo ?? 'a repo the owner picks')}: ${String(i.title ?? i.prompt ?? '').slice(0, 80)}`,
    detail: (i) => JSON.stringify(i, null, 2),
    async run(i, c) {
      const resume = opt(i.resume)
      if (resume && !z.string().uuid().safeParse(resume).success) throw new Error('resume must be a session id (a UUID)')
      const prompt = str(i.prompt, 'prompt')
      const brief = { prompt, title: opt(i.title), worktree: opt(i.worktree), branch: opt(i.branch), model: opt(i.model), resume }
      const repo = matchRepo(c.ctx, opt(i.repo))
      if (!repo) {
        const asked = opt(i.repo)
        const choices = await pickChoices(c.ctx)
        const posted = c.widget('claude-code.pick_repo', { brief, ...(asked ? { asked } : {}), choices }, `Choose the repo folder for "${(brief.title ?? prompt).slice(0, 80)}": ${choices.map((x) => x.label).join(' / ') || 'Choose folder'}`)
        if (!posted) return 'Not started: no repo is configured for this request and no card could be shown. Ask the owner to open the Claude Code app and add a repo folder.'
        return "Waiting for the owner to choose which repo folder to use: a 'Choose repo' card is in the chat. The session starts as soon as they pick one. Do not retry or ask again."
      }
      const s = await create(c.ctx, { agentId: c.t.agent.id, source: c.source, repoId: repo.id, ...brief })
      if ('needsConfirmation' in s) return `Not started: free memory is ${s.freeMemoryPct}%, below 20%. The owner has to start the session from the Claude Code panel, where a confirm dialog appears. Tell them; do not retry.`
      return `Started session ${s.id} (${s.state}) in ${s.cwd}${s.branch ? ` on branch ${s.branch}` : ''}. Check progress with claude_code_status.`
    },
  },
  {
    name: 'claude_code_status',
    description: "Without an id: this Bot's Claude Code sessions (id · title · state · cost · step). With an id: that session's details, last message, files, merge state and recent activity.",
    properties: { id: S('Session id (optional)') },
    required: [],
    summary: (i) => (i.id ? `Check coding session ${String(i.id)}` : 'List coding sessions'),
    async run(i, c) {
      if (typeof i.id !== 'string' || !i.id) {
        return sessions(c.ctx).list(c.t.agent.id).sort((a, b) => b.createdAt - a.createdAt).map(row).join('\n') || 'No coding sessions.'
      }
      const s = own(c, i.id)
      const recent = events(c.ctx, s.id, 0, 5000).slice(-20).map(oneLine)
      return [
        row(s), `Repo: ${s.repoId} · ${s.cwd}${s.branch ? ` · ${s.branch}` : ''} · turns ${s.turns} · live ${s.live}`,
        ...(s.error ? [`Error: ${s.error}`] : []), ...(s.merge ? [`Merge: ${s.merge.state} (${s.merge.jobId})`] : []),
        `Files (${s.files.length}): ${s.files.slice(0, 30).join(', ') || 'none'}`, `Last message: ${s.lastText ?? '(none yet)'}`,
        'Recent activity:', ...recent,
      ].join('\n')
    },
  },
  {
    name: 'claude_code_steer',
    description: 'Send a follow-up instruction to a running Claude Code session; it is delivered mid-turn. Check status first.',
    properties: { id: S('Session id'), text: S('What to tell the session') },
    required: ['id', 'text'],
    write: true,
    summary: (i) => `Steer coding session ${String(i.id)}`,
    detail: (i) => String(i.text ?? ''),
    async run(i, c) {
      const s = own(c, i.id)
      await steer(c.ctx, s.id, str(i.text, 'text'))
      return `Sent to "${s.title}".`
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
  {
    name: 'claude_code_merge',
    description: "Queue QA (mode 'qa') or QA and merge into the repo's target checkout (default). Only when the session says it is done and has committed. Pushing stays the owner's click.",
    properties: { id: S('Session id'), mode: { type: 'string', enum: ['qa', 'merge'], description: "'qa' runs the checks only; 'merge' (default) runs them and merges" } },
    required: ['id'],
    write: true,
    summary: (i) => `Queue ${i.mode === 'qa' ? 'QA' : 'QA and merge'} for coding session ${String(i.id)}`,
    async run(i, c) {
      const s = own(c, i.id)
      const mode = i.mode === 'qa' ? 'qa' : 'merge'
      const job = enqueue(c.ctx, s.id, mode)
      return `Queued ${mode === 'qa' ? 'QA' : 'QA and merge'} job ${job.id} for "${s.title}". Check claude_code_status for the result.`
    },
  },
]
