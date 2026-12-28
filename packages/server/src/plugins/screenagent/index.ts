import type { PluginManifest } from '../types.js'
import { commandTask, screenAgentRoutes } from './routes.js'
import { dropRuns, enabled, expectRun, fallbackOf, refusal, statusWords, stopRuns, taskTooLong, unexpect, usedWords, WIDGET, type RunView } from './runs.js'
import { screenAgentTool } from './tool.js'
import { screenAgentWidgets } from './widgets.js'

/**
 * A screen agent for Bot computers (docs/screen-agent.md): a typed task, a planner that writes command lines,
 * and every action carried out by the Bot computer's own `computer` tool. No voice, no new ports, no process of its own.
 */
const screenagent: PluginManifest = {
  id: 'screenagent',
  name: 'Screen agent',
  icon: 'terminal',
  version: '0.1.0',
  description: "Give a Bot computer a typed task and watch it click through it, step by step",
  tools: [screenAgentTool],
  hot: ['screenagent_run'], // in view whenever the switch is on: the owner's /screenagent tells the Bot to call it at once
  outbound: [],
  // What it reports is read off the screen (web pages): the turn is tainted like after a screenshot.
  untrusted: ['screenagent_run'],
  // Every Bot has it once the owner turns the switch below on (and can be taken off it one by one); until then there is nothing to have.
  everyBot: true,
  defaultEnabled: false,
  suggestable: false,
  listed: true,
  requires: 'box',
  consumes: ['sandbox'],
  capabilities: ['box'],
  childExcluded: true,
  // Off until the owner flips this (Settings > Labs): with it off there is no tool, no prompt text, and the API and /screenagent refuse.
  settings: { fields: [
    { key: 'enabled', kind: 'toggle', label: 'Screen agent', desc: "Type /screenagent and a task in a Bot's chat. Every click and key still goes through that Bot's approvals.", default: false },
  ] },
  widgets: screenAgentWidgets,
  // iOS and other clients without a renderer draw this: the status, the last steps and Stop.
  cards: { [WIDGET]: { model: (data, state) => {
    const v = data as RunView
    if (!v || typeof v.task !== 'string') return undefined
    return {
      title: `Screen agent: ${v.task.slice(0, 80)}`, chip: statusWords(v.status), lines: [...(v.calls > 0 ? [usedWords(v)] : []), ...(v.summary ? [v.summary] : []), ...(v.said && v.said !== v.summary ? [v.said] : [])],
      rows: (v.steps ?? []).slice(-8).map((s) => ({ id: String(s.id), title: s.label, ...(s.note ? { detail: s.note } : {}), done: s.status === 'done' })),
      actions: state === 'active' && v.status === 'running' ? [{ label: 'Stop', action: 'stop' }] : [],
    }
  } } },
  client: { desktop: 'screenagent', ios: 'generic' },
  routes: screenAgentRoutes,
  guide: 'screenagent_run hands a multi-step task on your screen to a screen agent that works from screenshots; give it one self-contained task and report what it says came of it.',
  /**
   * The owner's entry: `/screenagent <task>` typed in a Bot's chat on any client (or sent by POST /api/screenagent/runs). The task is kept as typed,
   * and the Bot is told to start it; the run then lives in that turn, so approvals, Stop and the transcript are the turn's own.
   */
  turnRoute(ctx, { agent, req, initiator, busy }) {
    // Only the owner's own typing is a command: not a Bot's message, a plugin's text or a webhook's payload.
    if (initiator !== 'user' || req.from || req.scripted || req.wrapAs || !enabled(ctx)) return undefined
    const task = commandTask(req.text)
    if (!task) return undefined
    const long = taskTooLong(task)
    const cannot = (why: string): string => `The owner typed a /screenagent command, but it cannot start: ${why} Tell them that in one sentence`
    // Typed into a turn that is already running, it is a steer like any other: no run is promised for a turn that may never start one, and a run in other words than these is asked about first (tool.ts).
    // One that is too long is refused all the same (tool.ts holds the Bot to it), and other work goes on. As a preface: a message read in the middle of a turn comes without its note.
    if (busy) return long ? { preface: `${cannot(long)}, do not start a shorter one and do not do its task another way. Then go on with anything else they asked for.`, tell: true } : undefined
    const no = refusal(ctx, agent)?.message ?? long
    if (no) return { note: `${cannot(no)} and do nothing else.`, tell: true }
    expectRun(ctx, agent, task, req.messageId)
    return { note: 'The owner started a screen agent run with this message. Call screenagent_run now, once, with the text after "/screenagent" as the task, unchanged. Do not use the computer tool yourself for it and do not ask first. When it returns, tell the owner in one or two sentences what came of it.', tell: true }
  },
  // The turn for a /screenagent message ended without the Bot starting the run.
  turnDone: (ctx, e) => unexpect(ctx, { messageId: e.messageId }, 'error', 'The Bot answered without starting the run.'),
  onInterrupt: (ctx, t) => unexpect(ctx, { agentId: t.agentId }, 'stopped', 'Stopped before it started.'),
  halt: (ctx) => stopRuns(ctx),
  haltAgent: (ctx, id) => stopRuns(ctx, id),
  onAgentDelete: (ctx, id) => dropRuns(ctx, id),
  // A card left "Working" by a restart has no run behind it.
  start: (ctx) => {
    for (const e of ctx.tx.activeWidgets('screenagent')) {
      const v = e.body.kind === 'widget' ? e.body.data as RunView : undefined
      if (v?.status === 'running') { const next: RunView = { ...v, status: 'stopped', summary: 'Stopped: the server restarted.', endedAt: Date.now() }; ctx.tx.update(e.entryId, { data: next, fallback: fallbackOf(next), state: 'done', note: statusWords('stopped') } as never) }
    }
    return () => stopRuns(ctx)
  },
}
export default screenagent
