import { conversationTools } from '../../tools/conversation.js'
import { outputTools } from '../../tools/output.js'
import { planTools } from '../../tools/plan.js'
import { skillTools } from '../../tools/skills.js'
import { suggestTools } from '../../tools/suggest.js'
import { coreIndex, ctxTools, forgetSummaries, indexBlock, sweepSummaries } from './ctxindex.js'
import { CORE_GUIDE, guideText, migrateGuide } from './guide.js'
import type { PluginManifest } from '../types.js'
import { coreInbox, watchWidgets } from './inbox.js'
import { askOwner, coreWidgets, widgetRoutes } from './widgets.js'

/** Always on: plan, long-output reader, skills, suggestions. */
const core: PluginManifest = {
  id: 'core',
  name: 'Core',
  icon: 'brain',
  version: '1.0.0',
  description: 'Plan, conversation search, skills and suggestions',
  tools: [...conversationTools, ...planTools, ...outputTools, ...skillTools, ...suggestTools, askOwner, ...ctxTools],
  hot: ['todo_write', 'output_read', 'skill', 'ask_owner', 'ctx_search'],
  outbound: [],
  defaultEnabled: true,
  guide: CORE_GUIDE,
  migrate: migrateGuide,
  // The context index (a Bot's opt-in Tweaker › Context switch) goes last, so it ends the cached system prefix.
  contextOrder: 1000,
  context: (ctx, agent) => (ctx.settings.contextFor(agent).contextIndex ? indexBlock(ctx, agent) : undefined),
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
    app.get('/api/guide', (c) => c.json({ id: 'guide', title: 'Boathouse guide', format: 'markdown', content: guideText(), createdAt: 0, updatedAt: 0 }))
  },
  widgets: coreWidgets,
}
export default core
