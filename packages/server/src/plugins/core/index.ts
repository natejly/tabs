import { conversationTools } from '../../tools/conversation.js'
import { outputTools } from '../../tools/output.js'
import { planTools } from '../../tools/plan.js'
import { skillTools } from '../../tools/skills.js'
import { suggestTools } from '../../tools/suggest.js'
import { coreIndex, ctxTools, forgetSummaries, indexBlock, sweepSummaries } from './ctxindex.js'
import { CORE_GUIDE, guideText, migrateGuide } from './guide.js'
import { migrateFold } from './fold.js'
import { migrateSections } from './sections.js'
import { migrateOfficeSkills } from './office-skills.js'
import { migrateAppSkill } from './appskill.js'
import { migrateShortcutsSkill } from './shortcutsskill.js'
import type { PluginManifest } from '../types.js'
import { libraryRoutes } from '../../library.js'
import { connectCards, connectWidgets, offerConnect, refreshConnectCards } from './connect.js'
import { noticeCards, noticeWidgets } from './notice.js'
import { injected, opened } from '../manifest.js'
import { collect } from './ctxindex.js'
import { LOCAL_SEARCH_NAME } from '../../toolsearch.js'

const TOOL_LINE = /^- ([\w.-]+):/gm
const HIT_LINE = /^\[([^\]]+)\] (\w+) · (.*?)(?: · ~|$)/gm
import { askOwner, closeOnTypedReply, coreWidgets, skipCards, submitPlan, widgetRoutes } from './widgets.js'
import { dropEmojiEcho, reactTools, settleReactions } from './react.js'
import { skillRoutes } from './skillroutes.js'

const PLAN_NOTE = `[Plan mode is on. You are read-only until the owner taps Build: only read tools, ask_owner and submit_plan work, anything else is refused.
1. Explore first with the read-only tools. Never ask what you can find out yourself.
2. Ask only what you cannot discover, with ask_owner questions[]: rounds of 1-3 multiple-choice questions, 2-4 options each, the recommended option first and labelled "(Recommended)". At most about 3 rounds, or stop as soon as the plan is decision-complete.
3. Then call submit_plan with a concrete, ordered plan. It ends your turn; the owner builds it or replies with changes, in which case revise and submit again.
If the owner says "just do it" or similar, call submit_plan right away instead of executing.]`

/** Always on: plan, long-output reader, skills, suggestions. */
const core: PluginManifest = {
  id: 'core',
  halt: () => 0, // start() only sweeps summaries and mirrors widget events (no agent work); Stop all's turn/approval halt is the kernel's
  name: 'Core',
  icon: 'brain',
  version: '1.0.0',
  description: 'Plan, conversation search, skills and suggestions',
  tools: [...conversationTools, ...planTools, ...outputTools, ...skillTools, ...suggestTools, askOwner, submitPlan, ...reactTools, ...ctxTools],
  hot: ['todo_write', 'output_read', 'skill', 'skill_file', 'ask_owner', 'submit_plan', 'react', 'reply_to', 'ctx_search'],
  outbound: [],
  connectPrompt: offerConnect,
  turnDone: (ctx, e) => { if (e.source === 'user') dropEmojiEcho(ctx, e.agentId, e.messageId) }, // a later-round "👍" after react
  runEvent: (ctx, e) => settleReactions(ctx, e.sessionId), // not in turnDone: a stopped or resumed turn has none
  defaultEnabled: true,
  guide: CORE_GUIDE,
  // Each step on its own: one that fails (a skill over its size limit) must not cost the others. The first error is still the start's to log.
  migrate: (ctx) => {
    const failed: unknown[] = []
    for (const step of [migrateGuide, migrateAppSkill, migrateShortcutsSkill, migrateOfficeSkills, migrateFold, migrateSections]) try { step(ctx) } catch (e) { failed.push(e) }
    if (failed.length) throw failed[0]
  },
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
  notes: async (_ctx, agent) => (agent.planMode ? { text: PLAN_NOTE } : undefined),
  index: coreIndex,
  onAgentDelete: (ctx, id) => {
    void forgetSummaries(ctx, id)
    ctx.approvals.chatRules.forget(id)
  },
  cards: { ...noticeCards, ...connectCards },
  start: (ctx) => {
    sweepSummaries(ctx)
    const t = setInterval(() => sweepSummaries(ctx), 3_600_000)
    t.unref()
    const c = setInterval(() => { try { refreshConnectCards(ctx) } catch { /* the next tick tries again */ } }, 5_000) // a Connect card turns to "connected" once its app is ready
    c.unref()
    return () => { clearInterval(t); clearInterval(c) }
  },
  routes: (app, ctx) => {
    widgetRoutes(app, ctx)
    libraryRoutes(app, ctx)
    skillRoutes(app, ctx)
    app.get('/api/guide', (c) => c.json({ id: 'guide', title: 'Tabs guide', format: 'markdown', content: guideText(), createdAt: 0, updatedAt: 0 }))
  },
  widgets: { ...coreWidgets, ...noticeWidgets, ...connectWidgets }, // not coreWidgets alone: a typed reply closes those, a notice stays until the owner acts
  onSteer: skipCards,
  turnRoute: closeOnTypedReply,
}
export default core
