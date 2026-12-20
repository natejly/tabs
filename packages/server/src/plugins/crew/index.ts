import { CREW_COLORS, DEFAULT_CREW_SETTINGS, MAX_CREW_INSTRUCTIONS, type Crew } from '@boathouse/protocol'
import { z } from 'zod'
import { denyNonApp } from '../../auth.js'
import { HttpError, uid } from '../../util.js'
import { diskFiles } from '../files/disk.js'
import { files, purgeFile } from '../files/tools.js'
import type { PluginManifest } from '../types.js'
import { benchRoutes } from './bench.js'
import { conciergeBlock } from './concierge.js'
import { crewThreads, roomOf } from './driver.js'
import { inviteFromTurn } from './invite.js'
import { backfillActivity, dropFloorFields, migrateCrews } from './migrate.js'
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

const CONCIERGE = ['off', 'suggest', 'auto']

const plugin: PluginManifest = {
  id: 'crew',
  // a paired device may lower the crew spend caps and the concierge level, never raise them (a missing stored value is the default)
  deviceLoosens: {
    crew: (rc, bc) => {
      for (const k of ['costCapUsd', 'botHourlyUsd', 'botGlobalHourlyUsd'] as const) if (typeof rc[k] === 'number' && (rc[k] as number) > (typeof bc[k] === 'number' ? (bc[k] as number) : DEFAULT_CREW_SETTINGS[k])) return true
      return rc.concierge !== undefined && CONCIERGE.indexOf(rc.concierge as string) > CONCIERGE.indexOf((bc.concierge as string | undefined) ?? DEFAULT_CREW_SETTINGS.concierge)
    },
  },
  capabilities: ['gate'],
  performSuggestion: (ctx, { payload: p, memberIds }) => {
    if (p.kind !== 'crew' && p.kind !== 'group_chat') return undefined
    const crew = createCrew(ctx, { name: p.name, memberIds: memberIds.filter((id) => !ctx.agents.get(id)?.isMain) }) // the crew routes refuse the main Bot; a card made before that rule still names it
    return { result: { crewId: crew.id, memberIds }, detail: `Created crew "${crew.name}" (id ${crew.id}).` }
  },
  halt: () => 0, // threads.interruptAll (called by the kernel on Stop all) already stops every room; crew has no other in-flight work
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
  migrate: (ctx) => { migrateCrews(ctx); dropFloorFields(ctx); backfillActivity(ctx) },
  threads: crewThreads,
  turnDone: inviteFromTurn,
  onAgentDelete: (ctx, id) => {
    for (const c of crewsOf(ctx, id)) crews(ctx).put({ ...c, memberIds: c.memberIds.filter((m) => m !== id) })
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
      const b = z.object({ order: ids, pins: ids }).parse(await c.req.json())
      const ok = bots(), secs = new Set(crews(ctx).list().map((s) => s.id))
      const unknown = b.pins.find((i) => !ok.has(i)) ?? b.order.find((i) => !ok.has(i) && !secs.has(i))
      if (unknown) throw new HttpError(400, `Unknown id ${unknown}`)
      writeLayout(ctx, { order: b.order, pins: b.pins })
      return c.json(announce(ctx))
    })

    app.get('/api/crews/:id/floor', (c) => {
      const s = crew(c.req.param('id'))
      return c.json(roomOf(ctx, s.id)?.state() ?? { crewId: s.id, running: false, thinking: [] })
    })
    app.post('/api/crews/:id/stop', (c) => c.json({ hadActiveRun: ctx.loop.interrupt(crew(c.req.param('id')).id) }))

    app.patch('/api/crews/:id', async (c) => {
      const s = crew(c.req.param('id'))
      const b = z.object({ ...fields, memberIds: ids }).partial().parse(await c.req.json())
      if (b.memberIds) checkBots(b.memberIds)
      const memberIds = b.memberIds ? [...new Set(b.memberIds)] : s.memberIds
      const next: Crew = { ...s, ...b, memberIds }
      crews(ctx).put(next)
      announce(ctx)
      return c.json(next)
    })

    app.delete('/api/crews/:id', (c) => {
      if (c.req.query('files') === 'delete') { const no = denyNonApp(c); if (no) return no } // purges the crew's files for good
      const s = crew(c.req.param('id'))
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
      for (const r of ctx.scheduler.list(s.id)) ctx.scheduler.remove(r.id)
      crews(ctx).del(s.id)
      diskFiles(ctx).purgeOwner({ id: s.id, shared: true }) // the shared folder goes with the crew (its files were moved or deleted above)
      ctx.loop.interrupt(s.id)
      ctx.tx.removeAgent(s.id)
      writeLayout(ctx, { ...state(ctx).layout, order: state(ctx).layout.order.filter((id) => id !== s.id) })
      announce(ctx)
      return c.json({ ok: true, deletedFiles, movedFiles, ...(movedTo ? { movedTo } : {}) })
    })
  },
}
export default plugin
