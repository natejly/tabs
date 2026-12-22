import type { PluginManifest } from '../types.js'
import { screenAgentRoutes } from './routes.js'
import { fallbackOf, statusWords, stopRuns, WIDGET, type RunView } from './runs.js'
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
  // Off until the owner turns it on for a Bot; saved Bot lists are never rewritten.
  defaultEnabled: false,
  autoEnable: false,
  suggestable: false,
  listed: true,
  requires: 'box',
  consumes: ['sandbox'],
  capabilities: ['box', 'gate'], // gate: an owner-started run asks the approval gate for each action itself
  childExcluded: true,
  settings: { fields: [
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
