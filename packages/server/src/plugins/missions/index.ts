import { MISSION_LIMITS, MISSION_RETURN_TYPES, MISSION_STEP_EFFECTS, MISSION_STEP_MODES } from '@boathouse/protocol'
import type { Context } from 'hono'
import { z } from 'zod'
import { denyNonApp } from '../../auth.js'
import type { PluginManifest } from '../types.js'
import { askCard, askHandlers, handlers, needCard } from './card.js'
import { act, answerAsk, answerNeed, createMission, doneDecision, forkMission, haltMissions, onTurnDone, patchMission, pauseMission, pauseOnStop, paused, recoverMissions, replanDecision, resumeMission, reviewStep, schedule, startMission, stopMission, stopTicks, tick, tuning, turnNote } from './runner.js'
import { getMission, missionOfSession, missions, viewOf } from './store.js'
import { missionTools } from './tools.js'
import { waivesEdit } from '../workflows/stepmode.js'

const MISSION_TOOLS = new Set(missionTools.map((t) => t.name))

const budget = z.object({ totalUsd: z.number().positive().max(100_000).optional(), dailyUsd: z.number().positive().max(100_000).optional() })
const stepIn = z.object({
  id: z.string().max(40).optional(), title: z.string().max(MISSION_LIMITS.stepTitle), brief: z.string().max(MISSION_LIMITS.brief), assigneeId: z.string().max(64), dependsOn: z.array(z.string().max(40)).max(MISSION_LIMITS.steps * 2),
  expect: z.string().max(MISSION_LIMITS.expect), review: z.boolean(), effects: z.array(z.enum(MISSION_STEP_EFFECTS as [string, ...string[]])).max(3),
  returns: z.array(z.object({ name: z.string().max(40), type: z.enum(MISSION_RETURN_TYPES as [string, ...string[]]) })).max(10).optional(), workspace: z.string().max(300).optional(), mode: z.enum(MISSION_STEP_MODES as [string, ...string[]]).optional(), modeRequest: z.enum(['auto_accept_edits', 'full_access']).optional(), environment: z.string().max(100).optional(), issue: z.string().max(400).optional(), waitMerged: z.object({ url: z.string().max(300), until: z.enum(['merged', 'checks']).optional() }).optional(),
  baseRef: z.string().max(120).optional(), model: z.string().max(100).optional(), timeoutMin: z.number().min(1).max(1440).optional(),
})
const create = z.object({ crewId: z.string().min(1).max(64), goal: z.string().trim().min(1).max(MISSION_LIMITS.goal), doneWhen: z.string().trim().min(1).max(MISSION_LIMITS.doneWhen), leadId: z.string().max(64).optional(), budget: budget.optional() })
const patch = z.object({
  title: z.string().trim().min(1).max(MISSION_LIMITS.title), goal: z.string().trim().min(1).max(MISSION_LIMITS.goal), doneWhen: z.string().trim().min(1).max(MISSION_LIMITS.doneWhen), budget,
  steps: z.array(stepIn).max(MISSION_LIMITS.steps * 2), autoResume: z.boolean(),
}).partial()
const answer = z.object({ action: z.enum(['start', 'start_grant', 'replan_grant', 'discard', 'approve', 'changes', 'replan_approve', 'replan_reject', 'raise', 'resume', 'stop', 'done', 'not_yet']), note: z.string().max(1000).optional() })
const review = z.object({ stepId: z.string().min(1).max(40), decision: z.enum(['approve', 'changes']), note: z.string().max(1000).optional() })

/** Full app clients only (the Mac, iOS): the web side panel and bridge tokens get 403, and Bots have no way to call these. */
const own = (fn: (c: Context) => unknown) => async (c: Context) => denyNonApp(c) ?? c.json((await fn(c)) as object)
const id = (c: Context): string => c.req.param('id') ?? ''
const body = async (c: Context): Promise<unknown> => c.req.json().catch(() => ({}))

const plugin: PluginManifest = {
  id: 'missions',
  name: 'Missions',
  icon: 'list',
  version: '1.0.0',
  description: 'A crew goal that runs over days: the lead drafts a plan, the owner approves it, steps run as threads',
  tools: missionTools,
  hot: missionTools.map((t) => t.name), // hot, so the cold-tool list in the prompt is unchanged; each tool is offered only in its own mission session (`when`)
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  capabilities: ['host_shell'], // reads Your computers to check a step's environment
  collections: ['missions', 'mission_events'],
  widgets: { 'missions.need': needCard, 'missions.ask': askCard },
  ownsSession: (ctx, sid) => missions(ctx).list().some((m) => m.leadThreadId === sid || m.plan.some((s) => s.sessionId === sid)),
  denyTool: (ctx, t, def) => {
    if (def.readOnly) return undefined
    if (paused(ctx, t.mSessionId)) return 'Mission paused: the owner paused or stopped this mission, so this action did not run. Do not retry it.'
    // Step turns run as the owner's (initiator 'user'), so the Bot's Skip permissions would waive every card here too. Skip is for the chat the owner is watching, not an unattended step that reads colleagues' outputs.
    if (!MISSION_TOOLS.has(def.name) && missionOfSession(ctx, t.mSessionId)?.step?.mode === 'read_only') return 'This mission step is read-only, so this action did not run. Say in mission_step_done what you would have changed.'
    if (missionOfSession(ctx, t.mSessionId)?.step?.mode === 'full_access') return undefined // the owner gave this step Full access: it runs as under Skip, with Skip's floors
    if (ctx.agents.get(t.agent.id)?.skipPermissions && !MISSION_TOOLS.has(def.name) && missionOfSession(ctx, t.mSessionId)) return `Skip permissions is on for ${t.agent.name}, and mission steps never run under Skip, so this action did not run. Say so in mission_step_done; the owner turns Skip off to let the step run with approvals.`
    return undefined
  },
  sessionSkip: (ctx, t) => missionOfSession(ctx, t.mSessionId)?.step?.mode === 'full_access',
  waiveCard: (ctx, t, def, input) => { const st = missionOfSession(ctx, t.mSessionId)?.step; return st?.mode === 'auto_accept_edits' && waivesEdit(def.name, input, st.workspace, typeof input.deviceId !== 'string' || input.deviceId === ctx.bridge.localMachine(t.agent.id, true)?.machineId) },
  pinMachine: (ctx, sid) => missionOfSession(ctx, sid)?.step?.environment,
  async notes(ctx, _agent, m) {
    const text = m.t ? turnNote(ctx, m.t.mSessionId) : undefined
    return text ? { text } : undefined
  },
  onInterrupt: (ctx, t) => pauseOnStop(ctx, t.sessionId),
  turnDone: onTurnDone,
  halt: (ctx) => haltMissions(ctx),
  start(ctx) {
    handlers.act = act
    askHandlers.answer = answerAsk
    recoverMissions(ctx)
    const timer = setInterval(() => void tick(ctx), tuning.tickMs)
    timer.unref()
    const off = ctx.hub.subscribe((ch) => { if (ch === 'agent') schedule(ctx) }) // a turn ended or a Bot went idle
    return () => { clearInterval(timer); off(); stopTicks(ctx) }
  },
  onAgentDelete(ctx, id) {
    for (const m of missions(ctx).list()) if (m.status !== 'done' && m.status !== 'stopped' && (m.leadId === id || m.plan.some((s) => s.assigneeId === id && s.status !== 'done'))) schedule(ctx, 10)
  },
  routes(app, ctx) {
    app.get('/api/missions', own((c) => {
      const crewId = c.req.query('crewId')
      return missions(ctx).list().filter((m) => !crewId || m.crewId === crewId).reverse().map((m) => viewOf(ctx, m))
    }))
    app.post('/api/missions', async (c) => denyNonApp(c) ?? c.json(await createMission(ctx, create.parse(await body(c))), 201))
    app.patch('/api/missions/:id', own(async (c) => patchMission(ctx, id(c), patch.parse(await body(c)) as Parameters<typeof patchMission>[2])))
    app.post('/api/missions/:id/start', own(async (c) => startMission(ctx, id(c), { grant: ((await body(c)) as { grantModes?: unknown }).grantModes === true })))
    app.post('/api/missions/:id/review', own(async (c) => reviewStep(ctx, id(c), review.parse(await body(c)))))
    app.post('/api/missions/:id/replan', own(async (c) => { const b = z.object({ decision: z.enum(['approve', 'reject']), grantModes: z.boolean().optional() }).parse(await body(c)); return replanDecision(ctx, id(c), b.decision, { grant: b.grantModes === true }) }))
    app.post('/api/missions/:id/pause', own((c) => pauseMission(ctx, id(c))))
    app.post('/api/missions/:id/resume', own((c) => resumeMission(ctx, id(c))))
    app.post('/api/missions/:id/stop', own(async (c) => stopMission(ctx, id(c), ((await body(c)) as { confirm?: unknown }).confirm)))
    app.post('/api/missions/:id/fork', own((c) => forkMission(ctx, id(c))))
    app.post('/api/missions/:id/done', own(async (c) => doneDecision(ctx, id(c), z.object({ decision: z.enum(['done', 'not_yet']) }).parse(await body(c)).decision)))
    app.post('/api/missions/:id/answer', own(async (c) => answerNeed(ctx, id(c), answer.parse(await body(c)))))
    app.get('/api/missions/:id', own((c) => viewOf(ctx, getMission(ctx, id(c)))))
  },
}
export default plugin
