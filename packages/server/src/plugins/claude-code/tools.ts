import path from 'node:path'
import type { CodeEvent } from '@boathouse/protocol'
import { z } from 'zod'
import { eventLine, quoted } from '../../eventline.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { HttpError } from '../../util.js'
import { enqueue, qaReview } from './merge.js'
import { guardQuickFile } from '../coding/gate.js'
import { addRepo, matchRepo, pickChoices } from './repos.js'
import type { CodeControl } from '@boathouse/protocol'
import { control, create, evidenceOfAsync, fork, interrupt, repoShipsRules, REPO_RULES_WARNING, liveRec, queueNote, resume, save, steer, stop } from './runner.js'
import { codeBus, events, sessions, type Rec } from './store.js'

/** Scoped to the calling Bot, like meetings. */
const own = (c: ToolCtx, id: unknown): Rec => {
  const s = sessions(c.ctx).get(str(id, 'id'))
  if (!s || s.agentId !== c.t.agent.id) throw new Error('No such session')
  return s
}
/** A call from a tainted turn marks the session: its Bash always asks the owner and its reports keep the parent tainted. */
const mark = (c: ToolCtx, s: Rec): void => { if (!c.turn.tainted) return; const r = liveRec(c.ctx, s.id) ?? s; r.tainted = true; save(c.ctx, r) }
/** Worker text from a tainted session taints this turn and the chat, like a web read: an outbound call here or in the next owner turn needs its card. Clean sessions add nothing. */
const readTainted = (c: ToolCtx, s: Rec): void => { if (!s.tainted) return; c.turn.tainted = true; c.turn.sources.add('claude-code'); c.turn.chat?.add('claude-code') }
const GATED = { parentOnly: true, outboundWhenTainted: true } as const // ponytail: gated only once tainted (an always-outbound listing would card every owner start)
const opt = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const usd = (n: number): string => `$${n.toFixed(2)}`
const cost = (s: Rec): string => (s.costUsd === 0 && s.turns > 0 ? 'cost n/a' : usd(s.costUsd)) // live terminal turns carry no cost; 0 would read as free
const oneLine = (e: CodeEvent): string => {
  switch (e.kind) {
    case 'text': return `text: ${e.text.slice(0, 120)}`
    case 'thinking': return `thinking: ${e.text.slice(0, 120)}`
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
const NEWS = new Set(['waiting', 'idle', 'failed', 'stopped'])

export const codeTools: ToolDef[] = [
  {
    name: 'claude_code_start',
    ...GATED,
    description: "Real multi-file coding work in a repo (code changes, bug fixes, features, tests). Never for quick file or shell tasks (copy, move, rename, read, list, find, unzip, mkdir, delete, open a file): do those directly with host_shell or the host_* file tools. Start a Claude Code session on the owner's Mac in a repo: a configured one by id or label, or any git repo by absolute path. Give a clear brief. It runs in its own new git worktree by default. Sessions run in the background and show in the Coding tab; you get a message when a turn ends. The owner approves risky steps on the approval card. If repo is missing or not a known id/label (and not an absolute git repo path), the owner gets a 'Choose repo' card to pick the folder and the session starts when they do.",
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
    async prepare(i) { return guardQuickFile(i) },
    write: true,
    summary: (i, x) => `Start Claude Code in ${String(i.repo ?? 'a repo the owner picks')}: ${String(i.title ?? i.prompt ?? '').slice(0, 80)}${x && repoShipsRules(matchRepo(x.ctx, opt(i.repo))?.path ?? '') ? `. ${REPO_RULES_WARNING}` : ''}`,
    detail: (i) => JSON.stringify(i, null, 2),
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
      const s = await create(c.ctx, { agentId: c.t.agent.id, source: c.source, repoId: repo.id, ...brief, origin: 'agent', tainted: c.turn.tainted || undefined, parent: { agentId: c.t.agent.id, name: c.t.agent.name, sessionId: c.t.tSessionId || c.t.agent.currentSessionId } })
      if ('needsConfirmation' in s) return `Not started: free memory is ${s.freeMemoryPct}%, below 20%. Close other apps or sessions and try again; this cannot be overridden from here.`
      eventLine(c.ctx, c.t.tAgentId || c.t.agent.id, c.t.tSessionId || c.t.agent.currentSessionId, `Started coding ${quoted(s.title)}`, { kind: 'code', id: s.id })
      return `Started session ${s.id} (${s.state}) in ${s.cwd}${s.branch ? ` on branch ${s.branch}` : ''}. Check progress with claude_code_status.`
    },
  },
  {
    name: 'claude_code_status',
    readOnly: true,
    poll: true,
    description: "The worker tree. Without an id: this Bot's Claude Code sessions, each as id · title · state · cost · step · turn id, then who started it and the last brief it was given. With an id: that session's details, last message, files, merge state and recent activity. Use the turn id as expectedTurnId when steering or interrupting.",
    properties: { id: S('Session id (optional)') },
    required: [],
    summary: (i) => (i.id ? `Check coding session ${String(i.id)}` : 'List coding sessions'),
    async run(i, c) {
      if (typeof i.id !== 'string' || !i.id) {
        return sessions(c.ctx).list(c.t.agent.id).sort((a, b) => b.createdAt - a.createdAt).map(row).join('\n') || 'No coding sessions.'
      }
      const s = own(c, i.id)
      readTainted(c, s) // the whole final text (16 KB) is worker output
      const recent = events(c.ctx, s.id, 0, 5000).slice(-20).map(oneLine)
      return [
        row(s), `Repo: ${s.repoId} · ${s.cwd}${s.branch ? ` · ${s.branch}` : ''} · turns ${s.turns} · live ${s.live}`,
        ...(s.error ? [`Error: ${s.error}`] : []), ...(s.merge ? [`Merge: ${s.merge.state} (${s.merge.jobId})`] : []),
        `Files (${s.files.length}): ${s.files.slice(0, 30).join(', ') || 'none'}`, `Last message: ${s.lastText ?? '(none yet)'}`,
        ...(s.state === 'idle' || s.state === 'failed' || s.state === 'stopped' ? [await evidenceOfAsync(s)] : []),
        'Recent activity:', ...recent,
      ].join('\n')
    },
  },
  {
    name: 'claude_code_steer',
    ...GATED,
    description: 'Send an instruction to a live Claude Code session, delivered now (mid-turn, or it wakes an idle one into a new turn). A session that finished and was closed is resumed with your message. Pass expectedTurnId from claude_code_status so you do not steer a turn that already ended. For FYI context that should not start work, use claude_code_note.',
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
    name: 'claude_code_interrupt',
    description: 'Interrupt the current turn of a live Claude Code session; it goes idle and keeps its context. Pass expectedTurnId from claude_code_status to avoid interrupting a newer turn.',
    properties: { id: S('Session id'), expectedTurnId: S('Turn id from claude_code_status') },
    required: ['id'],
    write: true,
    summary: (i) => `Interrupt coding session ${String(i.id)}`,
    async run(i, c) {
      const s = own(c, i.id)
      await interrupt(c.ctx, s.id, opt(i.expectedTurnId))
      return `Interrupted "${s.title}".`
    },
  },
  {
    name: 'claude_code_control',
    description: 'Change a Claude Code session mid-run. op: model, effort (low..max), permissionMode (default, plan, dontAsk), compact, clear, background, stopTask, mcpToggle, mcpReconnect, reloadPlugins, rewind, refreshCaps (lists the models, slash commands, agents and MCP servers Claude Code reports). SDK sessions use the control channel; live-terminal sessions get the typed equivalent or an error naming why it is unavailable.',
    properties: { id: S('Session id'), op: S('Control name'), value: S('Model id, effort level, permission mode, or task id'), name: S('MCP server name'), enabled: { type: 'boolean', description: 'mcpToggle: on or off' }, messageId: S('rewind: the owner message uuid') },
    required: ['id', 'op'],
    write: true,
    summary: (i) => `Control coding session ${String(i.id)}: ${String(i.op)}`,
    async run(i, c) {
      const s = own(c, i.id)
      const op = str(i.op, 'op')
      if (op === 'settings') throw new Error('Session settings are owner-only')
      if (op === 'permissionMode' && i.value === 'acceptEdits') throw new Error('Only the owner can let a session accept edits on its own')
      const out = await control(c.ctx, s.id, { op, ...(i.value !== undefined ? { value: op === 'thinking' ? Number(i.value) : i.value } : {}), ...(i.name !== undefined ? { name: i.name } : {}), ...(i.enabled !== undefined ? { enabled: i.enabled } : {}), ...(i.messageId !== undefined ? { messageId: i.messageId } : {}) } as CodeControl)
      return `${op} sent to "${s.title}".${out && typeof out === 'object' && !('ok' in out) ? ` ${JSON.stringify(out).slice(0, 1500)}` : ''}`
    },
  },
  {
    name: 'claude_code_fork',
    description: 'Branch a Claude Code session into a new session in the same folder that starts from its conversation, optionally only up to one owner message (at: its uuid from the session events).',
    properties: { id: S('Session id'), at: S('Owner message uuid to branch from (default: the end)'), prompt: S('First message for the branch') },
    required: ['id'],
    write: true,
    summary: (i) => `Branch coding session ${String(i.id)}`,
    async run(i, c) {
      const s = own(c, i.id)
      mark(c, s)
      const r = await fork(c.ctx, s.id, { at: opt(i.at), prompt: opt(i.prompt), source: 'agent', origin: 'agent' })
      return 'needsConfirmation' in r ? `Not branched: free memory is ${r.freeMemoryPct}%.` : `Branched "${s.title}" into session ${r.id}.`
    },
  },
  {
    name: 'claude_code_note',
    description: "Queue an FYI note for a Claude Code session's NEXT turn. It does not wake the session or start work (unlike steer or resume); it is prepended to the next prompt.",
    properties: { id: S('Session id'), text: S('The note') },
    required: ['id', 'text'],
    write: true,
    summary: (i) => `Queue a note for coding session ${String(i.id)}`,
    detail: (i) => String(i.text ?? ''),
    async run(i, c) {
      const s = own(c, i.id)
      queueNote(c.ctx, s.id, str(i.text, 'text'))
      return `Queued a note for "${s.title}"; it arrives with its next turn.`
    },
  },
  {
    name: 'claude_code_wait',
    readOnly: true,
    poll: true,
    description: 'Block until one of the sessions has news (turn finished, failed, stopped, waiting for the owner to approve, or owner input) or the timeout passes. Use instead of polling claude_code_status when you have nothing else to do.',
    properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Session ids to watch' }, timeoutMs: { type: 'number', description: 'Max wait in ms (default 60000, min 1000, max 300000)' } },
    required: ['ids'],
    summary: (i) => `Wait for coding sessions ${[i.ids].flat().join(', ')}`,
    async run(i, c) {
      const ids = [...new Set((Array.isArray(i.ids) ? i.ids : String(i.ids ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean))].map((id) => own(c, id).id)
      if (!ids.length) throw new Error('ids is required')
      const ms = Math.min(Math.max(Math.floor(Number(i.timeoutMs)) || 60_000, 1000), 300_000)
      const cur = (id: string): Rec => liveRec(c.ctx, id) ?? sessions(c.ctx).get(id)!
      const ended = (id: string): boolean => { const s = cur(id); return s.state === 'failed' || s.state === 'stopped' || (s.state === 'idle' && !liveRec(c.ctx, id)) } // a live idle session (owner-opened) is not news: it may take a steer
      let news = ids.filter((id) => cur(id).state === 'waiting' || ended(id))
      let steered = false
      if (!news.length) {
        let h!: (sid: string, e: CodeEvent) => void
        let tm!: NodeJS.Timeout
        news = await new Promise<string[]>((res) => {
          const end = (r: string[]) => (clearTimeout(tm), c.signal.removeEventListener('abort', ab), c.steerSignal?.removeEventListener('abort', st), codeBus.off('event', h), res(r))
          const ab = () => end([])
          const st = () => { steered = true; end([]) }
          h = (sid, e) => { if (ids.includes(sid) && (e.kind === 'result' || (e.kind === 'status' && NEWS.has(e.state)) || (e.kind === 'note' && e.text.startsWith('Owner')))) end([sid]) }
          tm = setTimeout(() => end([]), ms)
          codeBus.on('event', h)
          if (c.signal.aborted) ab()
          else c.signal.addEventListener('abort', ab, { once: true })
          if (c.steerSignal?.aborted) st() // L11: the owner wrote; stop waiting
          else c.steerSignal?.addEventListener('abort', st, { once: true })
        })
        if (steered) return 'interrupted by owner message; answer them, then wait again if you still need to'
      }
      for (const id of ids) readTainted(c, cur(id)) // error and step lines are worker output
      const line = (id: string) => { const s = cur(id); return `${s.id} · ${s.title} · ${s.state} · turn ${s.turnId ?? '-'}${s.step ? ` · ${s.step}` : ''}${s.error ? ` · error: ${s.error.slice(-200)}` : ''}` }
      return [news.length ? `News: ${news.join(', ')}` : 'timed out', ...ids.map(line)].join('\n')
    },
  },
  {
    name: 'claude_code_resume',
    ...GATED,
    description: 'Start a new turn on a stopped or closed Claude Code session (optionally with a new prompt). Queued notes are delivered with it. On a session that is still live (even idle, waiting for input) a prompt is delivered to it as a new turn.',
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
        return `Sent to live session "${s.title}" as a new turn. Check progress with claude_code_status.`
      }
      const r = await resume(c.ctx, s.id, opt(i.prompt))
      if (r) return `Not resumed: free memory is ${r.freeMemoryPct}%, below 20%. Close other apps or sessions and try again; this cannot be overridden from here.`
      return `Resumed "${s.title}". Check progress with claude_code_status.`
    },
  },
  {
    name: 'claude_code_logs',
    readOnly: true,
    description: "The last events of a Claude Code session (text, tools, results, notes), oldest first.",
    properties: { id: S('Session id'), limit: { type: 'number', description: 'How many events (default 50, max 200)' } },
    required: ['id'],
    summary: (i) => `Read logs of coding session ${String(i.id)}`,
    async run(i, c) {
      const s = own(c, i.id)
      readTainted(c, s)
      const n = Math.min(Math.max(Math.floor(Number(i.limit)) || 50, 1), 200)
      return [row(s), ...events(c.ctx, s.id, 0, 5000).slice(-n).map(oneLine)].join('\n')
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
    ...GATED,
    description: "Queue QA (mode 'qa') or QA and merge into the repo's target checkout (default). Only when the owner explicitly asks for QA or a merge; never on your own after a session finishes. Pushing stays the owner's click.",
    properties: { id: S('Session id'), mode: { type: 'string', enum: ['qa', 'merge'], description: "'qa' runs the checks only; 'merge' (default) runs them and merges" } },
    required: ['id'],
    write: true,
    summary: (i) => `Queue ${i.mode === 'qa' ? 'QA' : 'QA and merge'} for coding session ${String(i.id)}`,
    async run(i, c) {
      const s = own(c, i.id)
      mark(c, s)
      const mode = i.mode === 'qa' ? 'qa' : 'merge'
      const cmd = await qaReview(c.ctx, s)
      if (cmd) { // E20: the command comes from the worktree or the diff touches what it runs; the owner sees it first (Skip on an attended turn waives, inside gate)
        const g = await c.ctx.gate.ask({ t: c.t, surface: 'host_shell', toolName: 'claude_code_merge', toolUseId: c.toolUseId, toolEntryId: c.toolEntryId, input: { id: s.id, mode, command: cmd }, intent: `Run the QA command ${cmd}`, summary: `Run QA command: ${cmd}`.slice(0, 300), detail: `This command comes from the session's own files, or the session changed package.json, a lockfile or scripts/:\n\n${cmd}`, title: 'Claude Code: run QA command', strict: true, signal: c.signal, source: c.source })
        if (!g.ok) return `Not queued: the owner did not approve running "${cmd}".`
      }
      const job = enqueue(c.ctx, s.id, mode)
      return `Queued ${mode === 'qa' ? 'QA' : 'QA and merge'} job ${job.id} for "${s.title}". Check claude_code_status for the result.`
    },
  },
]
