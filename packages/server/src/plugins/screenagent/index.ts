import type { PluginManifest } from '../types.js'
import { commandTask, screenAgentRoutes } from './routes.js'
import { enabled, expectRun, fallbackOf, refusal, statusWords, stopRuns, unexpect, WIDGET, type RunView } from './runs.js'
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
  hot: [],
  outbound: [],
  // What it reports is read off the screen (web pages): the turn is tainted like after a screenshot.
  untrusted: ['screenagent_run'],
  defaultEnabled: false,
  suggestable: false,
  listed: true,
  requires: 'box',
  consumes: ['sandbox'],
  capabilities: ['box'],
  childExcluded: true,
  // Off until the owner flips this: with it off there is no tool, no prompt text, and the API and /screenagent refuse.
  settings: { fields: [
    { key: 'enabled', kind: 'toggle', label: 'Screen agent (experimental)', desc: "Lets you (/screenagent in a Bot's chat) or a Bot hand a typed task to a screen agent that works on the Bot's computer from screenshots. Each click and key still goes through that Bot's approvals.", default: false },
    { key: 'maxTurns', kind: 'number', label: 'Most rounds per task', desc: 'How many times the screen agent may look at the screen and act before it gives up.', min: 1, max: 40, default: 25 },
    { key: 'verifyDone', kind: 'toggle', label: 'Check the screen before saying done', desc: 'One more look at the end to confirm the task really finished.', default: true },
  ] },
  widgets: screenAgentWidgets,
  // iOS and other clients without a renderer draw this: the status, the last steps and Stop.
  cards: { [WIDGET]: { model: (data, state) => {
    const v = data as RunView
    if (!v || typeof v.task !== 'string') return undefined
    return {
      title: `Screen agent: ${v.task.slice(0, 80)}`, chip: statusWords(v.status), lines: [...(v.summary ? [v.summary] : []), ...(v.said && v.said !== v.summary ? [v.said] : [])],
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
  turnRoute(ctx, { agent, req, initiator }) {
    if (initiator !== 'user' || !enabled(ctx)) return undefined
    const task = commandTask(req.text)
    if (!task) return undefined
    const no = refusal(ctx, agent)
    if (no) return { note: `The owner typed a /screenagent command, but it cannot start: ${no.message} Tell them that in one sentence and do nothing else.` }
    expectRun(ctx, agent, task, req.messageId)
    return { note: 'The owner started a screen agent run with this message. Call screenagent_run now, once, with the text after "/screenagent" as the task, unchanged. Do not use the computer tool yourself for it and do not ask first. When it returns, tell the owner in one or two sentences what came of it.' }
  },
  // The turn for a /screenagent message ended without the Bot starting the run.
  turnDone: (ctx, e) => unexpect(ctx, { messageId: e.messageId }, 'error', 'The Bot answered without starting the run.'),
  onInterrupt: (ctx, t) => unexpect(ctx, { agentId: t.agentId }, 'stopped', 'Stopped before it started.'),
  halt: (ctx) => stopRuns(ctx),
  haltAgent: (ctx, id) => stopRuns(ctx, id),
  onAgentDelete: (ctx, id) => void stopRuns(ctx, id),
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
