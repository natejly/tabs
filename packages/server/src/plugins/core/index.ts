import { conversationTools } from '../../tools/conversation.js'
import { outputTools } from '../../tools/output.js'
import { planTools } from '../../tools/plan.js'
import { skillTools } from '../../tools/skills.js'
import { suggestTools } from '../../tools/suggest.js'
import { coreIndex, ctxTools, forgetSummaries, indexBlock, sweepSummaries } from './ctxindex.js'
import { CORE_GUIDE, guideText, migrateGuide } from './guide.js'
import type { PluginManifest } from '../types.js'
import { libraryRoutes } from './library.js'
import { coreInbox, watchWidgets } from './inbox.js'
import { injected, opened } from '../manifest.js'
import { collect } from './ctxindex.js'
import { LOCAL_SEARCH_NAME } from '../../toolsearch.js'

const TOOL_LINE = /^- ([\w.-]+):/gm
const HIT_LINE = /^\[([^\]]+)\] (\w+) · (.*?)(?: · ~|$)/gm
import { askOwner, coreWidgets, skipCards, widgetRoutes } from './widgets.js'
import { reactTools } from './react.js'

/** Always on: plan, long-output reader, skills, suggestions. */
const core: PluginManifest = {
  id: 'core',
  name: 'Core',
  icon: 'brain',
  version: '1.0.0',
  description: 'Plan, conversation search, skills and suggestions',
  tools: [...conversationTools, ...planTools, ...outputTools, ...skillTools, ...suggestTools, askOwner, ...reactTools, ...ctxTools],
  hot: ['todo_write', 'output_read', 'skill', 'ask_owner', 'react', 'reply_to', 'ctx_search'],
  outbound: [],
  defaultEnabled: true,
  guide: CORE_GUIDE,
  migrate: migrateGuide,
  // The context index (a Bot's opt-in Dev mode › Context switch) goes last, so it ends the cached system prefix.
  contextOrder: 1000,
  context: (ctx, agent) => (ctx.settings.contextFor(agent).contextIndex ? indexBlock(ctx, agent) : undefined),
  contextInfo: () => ({ label: 'Context index', group: 'index' }),
  injected: (ctx, agent) => (ctx.settings.contextFor(agent).contextIndex ? [injected('core', 'index', 'index', `Context index (${collect(ctx, agent).length} items)`)] : []),
  opened: (ctx, agent, tool, i, out) => {
    const id = String(i.id ?? i.name ?? '')
    if (tool === 'skill') return [opened('core', 'skill', id, id)]
    if (tool === 'output_read') return [opened('core', 'output', id, `Stored output ${id}`)]
    if (tool === 'conversation_read') return [opened('core', 'chat', id, `Past chat ${id}`)]
    if (tool === 'ctx_search') return [...out.matchAll(HIT_LINE)].map((m) => opened('core', m[2]!, m[1]!, m[3]!)).map((x) => ({ ...x, how: 'opened' as const }))
    if (tool === LOCAL_SEARCH_NAME) return [...out.matchAll(TOOL_LINE)].map((m) => opened('core', 'tool', m[1]!, `Loaded tool ${m[1]}`))
    return []
  },
  index: coreIndex,
  onAgentDelete: (ctx, id) => {
    void forgetSummaries(ctx, id)
    for (const i of ctx.inbox.list({ agentId: id, includeArchived: true })) ctx.inbox.retract(i.id)
  },
  inbox: coreInbox,
  start: (ctx) => {
    sweepSummaries(ctx)
    const t = setInterval(() => sweepSummaries(ctx), 3_600_000)
    t.unref()
    const off = watchWidgets(ctx)
    return () => (clearInterval(t), off())
  },
  routes: (app, ctx) => {
    widgetRoutes(app, ctx)
    libraryRoutes(app, ctx)
    app.get('/api/guide', (c) => c.json({ id: 'guide', title: 'Boathouse guide', format: 'markdown', content: guideText(), createdAt: 0, updatedAt: 0 }))
  },
  widgets: coreWidgets,
  onSteer: skipCards,
}
export default core
