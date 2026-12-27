// Duplicate a Bot, save its setup to a file, make a new Bot from a file. The owner's own device only.
import { autonomyPatch, BOT_FILE_MAX, chatStepPatch, DEFAULT_PROACTIVITY, mateFor, MATE_COLORS, stepOfAutonomy, SURFACES, type Agent, type AgentInput, type Autonomy, type BotCopyInfo, type BotFileExport, type BotFileView, type MateColor, type Mode, type RoutineCode, type Surface } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { proactivityOf } from '../../agents.js'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { normModel } from '../../providers/models.js'
import { usableModels } from '../../providers/keys.js'
import { rawCtx } from '../../rawctx.js'
import { actorOf } from '../../scheduler.js'
import { errMsg, HttpError } from '../../util.js'
import { checkTrigger, type Stored } from '../routines/triggers.js'
import { botName, isChoice, readBotFile, writeBotFile, type BotFile } from './botfile.js'

/**
 * A Bot whose instructions somebody else wrote asks before every write or send until the owner says otherwise, in this chat and later ones. It cannot message or ask
 * another Bot either: that one acts at its own level, so "Ask first" would hold only for what the new Bot does itself.
 */
const ASK_FIRST: AgentInput = { ...chatStepPatch('ask'), lasting: true, pauseBotMessages: true }

const botOf = (ctx: Ctx, id: string): Agent => {
  const a = ctx.agents.get(id)
  if (a?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  return a
}

/** All or nothing: when `fill` throws, the half-made Bot and its routines are gone again. */
function make(ctx: Ctx, input: AgentInput, fill: (id: string) => void): Agent {
  const k = rawCtx(ctx) // the owner asked for this Bot on their own device
  const a = k.agents.create(input)
  try { fill(a.id) } catch (e) {
    for (const r of k.scheduler.list(a.id)) k.scheduler.remove(r.id)
    k.agents.remove(a.id)
    throw e
  }
  k.plugins.agentCreated(k.agents.get(a.id)!, input)
  return k.agents.get(a.id)!
}

// ---- duplicate ----

/** A webhook needs an address of its own, and a routine another plugin feeds or keeps a record of is that plugin's to make. */
const copyable = (ctx: Ctx, r: Stored): boolean => r.trigger.kind !== 'webhook' && !r.feed && !ctx.plugins.ownsRoutine(r.id) && r.state !== 'done' && !(r.trigger.kind === 'once' && r.trigger.at <= Date.now())

function copyInfo(ctx: Ctx, a: Agent): BotCopyInfo {
  const rs = ctx.scheduler.list(a.id).filter((r) => !r.internal && r.state !== 'done'), hb = proactivityOf(a).heartbeat
  return {
    routines: rs.filter((r) => copyable(ctx, r)).map((r) => ({ id: r.id, name: r.name, trigger: r.trigger, paused: r.state !== 'active' })),
    skipped: rs.filter((r) => !copyable(ctx, r)).map((r) => r.name),
    ...(hb.enabled ? { heartbeatMinutes: hb.everyMinutes } : {}),
  }
}

/** Same shape, a color no Bot of that shape has yet, so the two can be told apart in the sidebar (an owner's photo stays). */
function look(ctx: Ctx, a: Agent): AgentInput['avatar'] {
  const mate = mateFor(a.id, a.avatar, a.isMain)
  const used = new Set(ctx.agents.list().map((b) => mateFor(b.id, b.avatar, b.isMain)).filter((m) => m.shape === mate.shape).map((m) => m.color))
  const all = Object.keys(MATE_COLORS) as MateColor[]
  const color = all.find((c) => !used.has(c)) ?? all[(all.indexOf(mate.color) + 1) % all.length]!
  return { glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'ink' }, ...a.avatar, mate: { shape: mate.shape, color } }
}

const STRICT: Mode[] = ['always-allow', 'auto-review', 'needs-approval', 'blocked']
const holds = (a: Mode, b: Mode): boolean => STRICT.indexOf(a) >= STRICT.indexOf(b)

/**
 * What the copy is held to: the Bot's own level (Bot settings, not a mode picked for one chat) and surface modes, wherever they hold it at least as much as
 * the settings every Bot follows. What only loosens those stays behind: Always allow, Act on its own, Skip permissions, a looser level or mode.
 */
function limitsOf(ctx: Ctx, a: Agent): { level?: Autonomy; modes: NonNullable<AgentInput['approvalModes']> } {
  const g = ctx.settings.get()
  const own = a.autonomyBase !== 'high' && (a.autoBase ?? a.autoMode) === false ? 'careful' : a.autonomyBase // no reviewer = Ask first
  let level: Autonomy | undefined
  if (own && own !== 'high') { // a level replaces every general setting at once, so it is kept only when none of them is stricter; Ask first is as strict as both
    const p = autonomyPatch(own)
    const all = SURFACES.every((s) => g.approvalModes[s] === 'blocked' || holds(p.approvalModes[s], g.approvalModes[s])) && (g.assistant.decide || !p.assistant.decide) && (g.autoReview.isEnabled || !p.autoReview.isEnabled)
    level = all ? own : 'careful'
  }
  const base = level ? autonomyPatch(level).approvalModes : g.approvalModes
  const modes = (Object.entries(a.approvalModes ?? {}) as [Surface, Mode][]).filter(([s, m]) => m === 'blocked' || m === 'needs-approval' || (m === 'auto-review' && holds(m, base[s])))
  return { ...(level ? { level } : {}), modes: Object.fromEntries(modes) }
}

/** Not the session it keeps: that conversation is the first Bot's (a `fresh` run wipes it). The first run starts one and remembers it. */
const ownSession = ({ sessionId: _s, ...code }: RoutineCode): RoutineCode => code

function duplicate(ctx: Ctx, a: Agent, o: { name: string; routines: string[]; heartbeat: boolean }, by: ReturnType<typeof actorOf>): Agent {
  const mine = ctx.scheduler.list(a.id).filter((r) => !r.internal && copyable(ctx, r))
  const picked = [...new Set(o.routines)].map((id) => mine.find((r) => r.id === id) ?? (() => { throw new HttpError(400, 'That routine cannot be copied') })())
  for (const r of picked) if (r.state === 'active') checkTrigger(ctx, r.trigger, r.timezone)
  const p = structuredClone(proactivityOf(a))
  p.heartbeat.enabled &&= o.heartbeat
  const limits = limitsOf(ctx, a)
  return make(ctx, {
    name: o.name, emoji: a.emoji, color: a.color, instructions: a.instructions, model: a.model, proactivity: p,
    ...(a.blade ? { blade: a.blade } : {}), ...(a.badge ? { badge: a.badge } : {}), ...(a.role ? { role: a.role, roleBy: a.roleBy ?? 'auto' } : {}), avatar: look(ctx, a), avatarBy: 'owner',
    plugins: (a.plugins ?? ctx.plugins.idsFor(a)).filter((id) => ctx.plugins.get(id)), skills: (a.skills ?? []).filter((s) => ctx.skills.has(s)),
    ...(a.ambition ? { ambition: a.ambition } : {}), ...(a.codeRunsOn ? { codeRunsOn: a.codeRunsOn } : {}), ...(a.codingEngine ? { codingEngine: a.codingEngine } : {}), ...(a.codingModel ? { codingModel: a.codingModel } : {}),
    ...(a.agentBox ? { agentBox: a.agentBox } : {}), ...(a.runOn ? { runOn: a.runOn } : {}), ...(a.capabilities ? { capabilities: a.capabilities } : {}), approvalModes: limits.modes,
  }, (id) => {
    const k = rawCtx(ctx)
    k.agents.update(id, { ...(a.context ? { context: a.context } : {}), ...(a.pauseBotMessages ? { pauseBotMessages: true } : {}), ...(limits.level ? { ...chatStepPatch(stepOfAutonomy(limits.level)), lasting: true } : {}) })
    k.agents.switchedOff(id, a.pluginsOff ?? [])
    k.plugins.agentCopied(a, k.agents.get(id)!)
    for (const r of picked) {
      const n = k.scheduler.create(id, {
        name: r.name, prompt: r.prompt, trigger: r.trigger, triggerBy: r.triggerBy ?? 'owner', timezone: r.timezone, until: r.until, silent: true, ...(r.isolated ? { isolated: true } : {}),
        ...(r.reminder ? { reminder: r.reminder, reminderUntrusted: r.reminderUntrusted } : {}), ...(r.code ? { code: ownSession(r.code) } : {}), ...(r.gate ? { gate: r.gate } : {}),
      }, r.promptBy === 'owner' ? by : undefined) // who wrote the words is copied with them
      if (r.state !== 'active') k.scheduler.put({ ...k.scheduler.get(n.id)!, state: 'paused' })
    }
    ctx.audit.log('bot_duplicated', id, { from: a.id, routines: picked.length, ...by })
  })
}

// ---- file ----

const usable = async (ctx: Ctx, model: string | undefined): Promise<boolean> => !!model && (await usableModels(ctx).catch((): string[] => [])).includes(normModel(model))
/** Why this routine cannot run here (a bad schedule, or one more often than allowed). */
const problem = (ctx: Ctx, r: BotFile['routines'][number]): string | undefined => {
  try { ctx.scheduler.validate(r.cron, r.timezone ?? ctx.settings.timezone()); return undefined } catch (e) { return errMsg(e) }
}

async function viewOf(ctx: Ctx, f: BotFile, cleaned = false): Promise<BotFileView> {
  const { model, color: _c, blade: _b, badge: _g, ...bot } = f.bot
  return {
    ...bot,
    ...(model ? { model: { id: model, here: await usable(ctx, model) } } : {}),
    apps: [...new Set(f.apps)].map((id) => { const m = ctx.plugins.get(id); return isChoice(m) ? { id, name: m.name, here: true } : { id, name: id, here: false } }),
    skills: [...new Set(f.skills)].map((name) => ({ name, here: ctx.skills.has(name) })),
    routines: f.routines.map((r) => { const p = problem(ctx, r); return { ...r, timezone: r.timezone ?? ctx.settings.timezone(), ...(p ? { problem: p } : {}) } }),
    ...(cleaned ? { cleaned } : {}),
  }
}

async function exported(ctx: Ctx, a: Agent): Promise<BotFileExport> {
  const { text, leftOut, hidden } = writeBotFile(ctx, a)
  const { file } = readBotFile(text) // what is saved can always be read back, and the owner is shown the file itself
  const slug = a.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return { filename: `${slug || 'bot'}.tabsbot.json`, text, view: await viewOf(ctx, file), leftOut, hidden }
}

async function imported(ctx: Ctx, o: { text: string; name: string; apps: string[]; routines: number[]; heartbeat: boolean }, by: ReturnType<typeof actorOf>): Promise<Agent> {
  const { file } = readBotFile(o.text)
  const { bot } = file
  const apps = [...new Set(o.apps)]
  for (const id of apps) if (!file.apps.includes(id) || !isChoice(ctx.plugins.get(id))) throw new HttpError(400, `This file has no app "${id}" that can be turned on here`)
  const routines = [...new Set(o.routines)].map((i) => {
    const r = file.routines[i], p = r && problem(ctx, r)
    if (!r || p) throw new HttpError(400, p ?? 'This file has no such routine')
    return r
  })
  const model = (await usable(ctx, bot.model)) ? normModel(bot.model!) : ''
  // What any new Bot has, less every app, server and tool with a switch per Bot that the owner did not tick (a connection counts even while it lists no tools).
  const optional = (id: string): boolean => { const m = ctx.plugins.get(id); return !!m?.connection || isChoice(m) || !ctx.plugins.isBuiltin(id) }
  const defaults = ctx.plugins.defaultIds(), off = defaults.filter((id) => optional(id) && !apps.includes(id))
  return make(ctx, {
    name: o.name, instructions: bot.instructions, model, plugins: [...defaults.filter((id) => !off.includes(id)), ...apps], skills: file.skills.filter((s) => ctx.skills.has(s)),
    ...(bot.color ? { color: bot.color } : {}), ...(bot.blade ? { blade: bot.blade } : {}), ...(bot.badge ? { badge: bot.badge } : {}), ...(bot.role ? { role: bot.role, roleBy: 'auto' } : {}),
    ...(bot.avatar ? { avatar: bot.avatar, avatarBy: 'owner' } : {}),
    ...(bot.ambition ? { ambition: bot.ambition } : {}), ...(bot.codeRunsOn ? { codeRunsOn: bot.codeRunsOn } : {}), ...(bot.codingEngine ? { codingEngine: bot.codingEngine } : {}), ...(bot.codingModel ? { codingModel: bot.codingModel } : {}),
    proactivity: {
      heartbeat: { enabled: o.heartbeat && !!bot.heartbeatMinutes, everyMinutes: bot.heartbeatMinutes ?? DEFAULT_PROACTIVITY.heartbeat.everyMinutes },
      activeHours: bot.activeHours === undefined ? DEFAULT_PROACTIVITY.activeHours : bot.activeHours, digestTime: bot.digestTime === undefined ? DEFAULT_PROACTIVITY.digestTime : bot.digestTime,
    },
  }, (id) => {
    const k = rawCtx(ctx)
    k.agents.update(id, ASK_FIRST)
    k.agents.switchedOff(id, off)
    // No actor: the words are the file's, so a run treats them as a Bot's, not the owner's.
    for (const r of routines) k.scheduler.create(id, { name: r.name, prompt: r.reminder ? 'Reminder' : r.prompt!, cron: r.cron, timezone: r.timezone, until: !!r.until, silent: true, ...(r.reminder ? { reminder: r.reminder, reminderUntrusted: true } : {}) })
    ctx.audit.log('bot_imported', id, { apps, routines: routines.map((r) => r.name), heartbeat: o.heartbeat && !!bot.heartbeatMinutes, ...by })
  })
}

export function botCopyRoutes(app: Hono, ctx: Ctx): void {
  const own = (fn: (c: Context) => Promise<Response> | Response) => (c: Context) => denyNonOwner(c) ?? fn(c)
  const fileText = z.string().max(BOT_FILE_MAX, 'This file is too big to be a Bot file.')
  app.get('/api/botfile/:id/copy', own((c) => c.json(copyInfo(ctx, botOf(ctx, c.req.param('id')!)))))
  app.post('/api/botfile/:id/duplicate', own(async (c) => {
    const b = z.object({ name: botName, routines: z.array(z.string().max(100)).max(1000), heartbeat: z.boolean() }).strict().parse(await c.req.json())
    return c.json(duplicate(ctx, botOf(ctx, c.req.param('id')!), b, actorOf(c)), 201)
  }))
  app.get('/api/botfile/:id/export', own(async (c) => c.json(await exported(ctx, botOf(ctx, c.req.param('id')!)))))
  app.post('/api/botfile/read', own(async (c) => {
    const { file, cleaned } = readBotFile(z.object({ text: fileText }).strict().parse(await c.req.json()).text)
    return c.json(await viewOf(ctx, file, cleaned))
  }))
  app.post('/api/botfile/import', own(async (c) => {
    const b = z.object({ text: fileText, name: botName, apps: z.array(z.string().max(100)).max(200), routines: z.array(z.number().int().min(0)).max(100), heartbeat: z.boolean() }).strict().parse(await c.req.json())
    return c.json(await imported(ctx, b, actorOf(c)), 201)
  }))
}
