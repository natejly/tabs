import { CREW_COLORS, CREW_STYLES, MAX_CREW_INSTRUCTIONS, type Crew, type FloorTestRequest } from '@boathouse/protocol'
import { z } from 'zod'
import { HttpError, uid } from '../../util.js'
import type { WidgetType } from '../types.js'
import { diskFiles } from '../files/disk.js'
import { files, purgeFile } from '../files/tools.js'
import type { PluginManifest } from '../types.js'
import { benchRoutes } from './bench.js'
import { conciergeBlock } from './concierge.js'
import { armFloor, crewThreads, floorOf } from './driver.js'
import { inviteFromTurn } from './invite.js'
import { backfillActivity, backfillFloor, migrateCrews } from './migrate.js'
import { leadOf, testFloor } from './manager.js'
import { routeNote } from './route.js'
import { announce, createCrew, crews, crewsOf, state, writeLayout } from './store.js'

const color = z.enum(CREW_COLORS)
const fields = {
  name: z.string().trim().min(1).max(60),
  color,
  collapsed: z.boolean(),
  instructions: z.string().max(MAX_CREW_INSTRUCTIONS),
}
const ids = z.array(z.string().max(64)).max(500)
const floorFields = {
  leadId: z.string().max(64),
  style: z.enum(CREW_STYLES as [string, ...string[]]),
  discussRounds: z.number().int().min(1).max(4),
  participation: z.record(z.enum(['on', 'muted'])),
}
const arm = z.union([z.null(), z.object({ mode: z.literal('everyone') }), z.object({ mode: z.literal('just'), botId: z.string().max(64) }), z.object({ mode: z.literal('discuss'), rounds: z.number().int().min(1).max(4) })])

interface Clarify { title: string; body: string; options: { id: string; label: string; sub: string }[] }
/** The lead's "who should take this?" card. A tap acts like an @mention (queue: true: a button never counts as a typed reply that closes cards). */
const clarifyCard: WidgetType = {
  parse(v) {
    const d = v as Clarify
    if (!d || typeof d.title !== 'string' || !Array.isArray(d.options)) throw new Error('bad clarify card')
    return d
  },
  actions: {
    pick: {
      input: { option: { type: 'string', max: 100 } },
      async run(ctx, w, input) {
        const d = w.body.data as Clarify
        const o = d.options.find((x) => x.id === input.option) // stored options win over client input
        if (!o) throw new HttpError(400, 'Not one of the choices')
        if (o.id === 'never') return { state: 'done', note: 'Dropped. Nobody was asked' }
        const everyone = o.id === 'everyone'
        await ctx.loop.sendPrompt({ agentId: w.agentId, messageId: uid(), text: everyone ? '@everyone' : `@${o.label}`, ...(everyone ? {} : { mentions: [{ type: 'mention' as const, id: o.id, name: o.label }] }), initiator: 'user', queue: true })
        return { state: 'done', note: everyone ? 'You picked Everyone' : `You picked ${o.label}` }
      },
    },
  },
}

/** After membership changes: the lead stays a member (else the first one), and participation keeps only members. */
const fixFloor = (c: Crew): Crew => ({ ...c, leadId: c.memberIds.includes(c.leadId) ? c.leadId : (c.memberIds[0] ?? ''), participation: Object.fromEntries(Object.entries(c.participation ?? {}).filter(([k]) => c.memberIds.includes(k))) })

const plugin: PluginManifest = {
  id: 'crew',
  capabilities: ['gate'],
  performSuggestion: (ctx, { payload: p, memberIds }) => {
    if (p.kind !== 'crew' && p.kind !== 'group_chat') return undefined
    const crew = createCrew(ctx, { name: p.name, memberIds })
    return { result: { crewId: crew.id, memberIds }, detail: `Created crew "${crew.name}" (id ${crew.id}).` }
  },
  halt: () => 0, // threads.interruptAll (called by the kernel on Stop all) already stops every floor; crew has no other in-flight work
  name: 'Crews',
  icon: 'folder',
  version: '1.0.0',
  description: 'Groups of Bots as rail folders, with a shared brief, shared files and one thread',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  ambient: true,
  alwaysOn: true, // the main-Bot router (`notes`) runs for the main Bot whatever its plugin list
  // `sections` is the pre-crew table: read once by the migration, then empty.
  collections: ['crews', 'sections'],
  context: (ctx, agent) => {
    const blocks = crewsOf(ctx, agent.id).filter((c) => c.instructions.trim()).map((c) => `Crew "${c.name}":\n${c.instructions.trim()}`)
    const door = conciergeBlock(ctx, agent)
    return door || blocks.length ? [...blocks, ...(door ? [door] : [])] : undefined
  },
  notes: async (ctx, agent, m) => routeNote(ctx, agent, m),
  migrate: (ctx) => { migrateCrews(ctx); backfillFloor(ctx); backfillActivity(ctx) },
  widgets: { 'crew.clarify': clarifyCard },
  threads: crewThreads,
  turnDone: inviteFromTurn,
  onAgentDelete: (ctx, id) => {
    for (const c of crewsOf(ctx, id)) crews(ctx).put(fixFloor({ ...c, memberIds: c.memberIds.filter((m) => m !== id) }))
    announce(ctx)
  },
  routes: (app, ctx) => {
    benchRoutes(app, ctx)
    const crew = (id: string) => crews(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such crew') })()
    const bots = () => new Set(ctx.agents.list().filter((a) => !a.isMain).map((a) => a.id))
    const checkBots = (list: string[]) => {
      const ok = bots()
      for (const m of list) if (!ok.has(m)) throw new HttpError(400, `Unknown Bot ${m}`)
    }

    app.get('/api/crews', (c) => c.json(state(ctx)))

    app.post('/api/crews', async (c) => {
      const b = z.object({ ...fields, memberIds: ids }).partial().parse(await c.req.json())
      checkBots(b.memberIds ?? [])
      return c.json(createCrew(ctx, b), 201)
    })

    // Registered before /:id so "layout" is never read as an id.
    app.put('/api/crews/layout', async (c) => {
      const b = z.object({ order: ids, pins: ids, members: z.record(ids) }).parse(await c.req.json())
      const ok = bots(), secs = new Set(crews(ctx).list().map((s) => s.id))
      const unknown = [...b.pins, ...Object.values(b.members).flat()].find((i) => !ok.has(i)) ?? b.order.find((i) => !ok.has(i) && !secs.has(i)) ?? Object.keys(b.members).find((i) => !secs.has(i))
      if (unknown) throw new HttpError(400, `Unknown id ${unknown}`)
      const member = Object.values(b.members).flat()
      const dup = member.find((id, i) => member.indexOf(id) !== i) ?? member.find((id) => b.order.includes(id))
      if (dup) throw new HttpError(400, `${dup} is in two places`)
      const home = new Map(Object.entries(b.members).flatMap(([sid, l]) => l.map((id) => [id, sid] as const)))
      for (const a of ctx.agents.list()) {
        if (a.isMain) continue
        const want = home.get(a.id)
        if (want !== a.homeCrewId) ctx.agents.update(a.id, { homeCrewId: want ?? null })
      }
      // Putting a Bot in a folder makes it a member too; taking it out of the folder leaves membership alone.
      for (const [sid, l] of Object.entries(b.members)) {
        const s = crews(ctx).get(sid)!
        const add = l.filter((id) => !s.memberIds.includes(id))
        if (add.length) crews(ctx).put({ ...s, memberIds: [...s.memberIds, ...add] })
      }
      writeLayout(ctx, { order: b.order, pins: b.pins, members: b.members })
      return c.json(announce(ctx))
    })

    app.get('/api/crews/:id/floor', (c) => {
      const s = crew(c.req.param('id'))
      return c.json(floorOf(ctx, s.id)?.state() ?? { crewId: s.id, running: false, thinking: [], lead: leadOf(s, s.memberIds.flatMap((m) => (ctx.agents.get(m) ? [{ id: m }] : []))) })
    })
    // The owner's chip for the next message (Ask everyone / Just <Bot> / Let them discuss); null clears it.
    app.put('/api/crews/:id/arm', async (c) => {
      const s = crew(c.req.param('id'))
      const o = arm.parse(await c.req.json())
      if (o?.mode === 'just' && !s.memberIds.includes(o.botId)) throw new HttpError(400, 'Not a member')
      armFloor(ctx, s.id, o)
      return c.json({ ok: true })
    })
    // "Test the floor": who would the picker choose for this message? One Background-model call; nothing is posted and no Bot runs.
    app.post('/api/crews/:id/floor/test', async (c) => {
      const s = crew(c.req.param('id'))
      const b = z.object({ message: z.string().trim().min(1).max(2000) }).parse(await c.req.json()) satisfies FloorTestRequest
      const history = ctx.tx.page(s.id, undefined, 12, s.threadSessionId).flatMap((e) => (e.body.kind === 'user_message' ? [{ who: e.body.from ? e.body.from.name : 'Owner', text: e.body.text }] : e.body.kind === 'assistant_text' && !e.body.streaming ? [{ who: ctx.agents.get(e.authorAgentId ?? '')?.name ?? 'Bot', text: e.body.text }] : []))
      return c.json(await testFloor(ctx, s, b.message, history))
    })
    app.post('/api/crews/:id/stop', (c) => c.json({ hadActiveRun: ctx.loop.interrupt(crew(c.req.param('id')).id) }))

    // A fresh conversation: a new thread session (the old transcript stays visible, like a Bot's).
    app.post('/api/crews/:id/fresh', (c) => {
      const s = crew(c.req.param('id'))
      ctx.loop.interrupt(s.id)
      const next: Crew = { ...s, threadSessionId: uid() }
      crews(ctx).put(next)
      ctx.tx.add(next.id, next.threadSessionId, { kind: 'notice', text: 'Started a fresh conversation' })
      announce(ctx)
      return c.json(next)
    })

    app.patch('/api/crews/:id', async (c) => {
      const s = crew(c.req.param('id'))
      const b = z.object({ ...fields, ...floorFields, memberIds: ids }).partial().parse(await c.req.json())
      if (b.memberIds) checkBots(b.memberIds)
      const memberIds = b.memberIds ? [...new Set(b.memberIds)] : s.memberIds
      if (b.leadId !== undefined && !memberIds.includes(b.leadId)) throw new HttpError(400, 'The lead must be a member')
      const next: Crew = fixFloor({ ...s, ...b, memberIds } as Crew)
      crews(ctx).put(next)
      // A Bot that leaves the crew leaves its folder too.
      for (const m of s.memberIds) if (!memberIds.includes(m) && ctx.agents.get(m)?.homeCrewId === s.id) ctx.agents.update(m, { homeCrewId: null })
      announce(ctx)
      return c.json(next)
    })

    app.delete('/api/crews/:id', (c) => {
      const s = crew(c.req.param('id'))
      const lay = state(ctx).layout
      const mine = lay.members[s.id] ?? []
      // Ungroup (default) keeps the crew's files: they move to the main Bot, else the first member Bot. Only ?files=delete deletes them.
      let deletedFiles = 0, movedFiles = 0
      let movedTo: { id: string; name: string } | undefined
      if (c.req.query('files') === 'delete') {
        for (const f of files(ctx).list(s.id)) deletedFiles += purgeFile(ctx, f.id) ? 1 : 0
      } else {
        const mine0 = files(ctx).list(s.id)
        if (mine0.length) {
          const bot = ctx.agents.list().find((a) => a.isMain) ?? s.memberIds.map((m) => ctx.agents.get(m)).find((a) => a?.kind === 'bot') ?? ctx.agents.ensureMain()
          for (const { ownerKind: _o, ...f } of mine0) {
            files(ctx).put({ ...f, agentId: bot.id })
            ctx.hub.publish('canvas', { type: 'updated', id: f.id, version: f.version })
            movedFiles++
          }
          movedTo = { id: bot.id, name: bot.name }
        }
      }
      for (const m of mine) ctx.agents.update(m, { homeCrewId: null })
      for (const r of ctx.scheduler.list(s.id)) ctx.scheduler.remove(r.id)
      crews(ctx).del(s.id)
      diskFiles(ctx).purgeOwner({ id: s.id, shared: true }) // the shared folder goes with the crew (its files were moved or deleted above)
      ctx.loop.interrupt(s.id)
      ctx.tx.removeAgent(s.id)
      // Members take the crew's place in the rail.
      writeLayout(ctx, { ...lay, order: lay.order.flatMap((id) => (id === s.id ? mine : [id])) })
      announce(ctx)
      return c.json({ ok: true, deletedFiles, movedFiles, ...(movedTo ? { movedTo } : {}) })
    })
  },
}
export default plugin
