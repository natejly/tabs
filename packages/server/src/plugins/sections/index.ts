import { MAX_SECTION_INSTRUCTIONS, SECTION_COLORS, type Section } from '@grokbot/protocol'
import { z } from 'zod'
import { HttpError, uid } from '../../util.js'
import { diskFiles } from '../files/disk.js'
import { files, purgeFile } from '../files/tools.js'
import type { PluginManifest } from '../types.js'
import { announce, readLayout, sectionFor, sections, state, writeLayout } from './store.js'

const color = z.enum(SECTION_COLORS)
const fields = {
  name: z.string().trim().min(1).max(60),
  color,
  collapsed: z.boolean(),
  instructions: z.string().max(MAX_SECTION_INSTRUCTIONS),
}
const ids = z.array(z.string().max(64)).max(500)

const plugin: PluginManifest = {
  id: 'sections',
  name: 'Sections',
  icon: 'folder',
  version: '1.0.0',
  description: 'Rail folders with a shared brief and files for the Bots and group chats inside',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  ambient: true,
  collections: ['sections'],
  context: (ctx, agent, _has, chat) => {
    const s = sectionFor(ctx, agent, chat)
    const text = s?.instructions.trim()
    return s && text ? `Section "${s.name}":\n${text}` : undefined
  },
  onAgentDelete: (ctx) => { announce(ctx) },
  routes: (app, ctx) => {
    const section = (id: string) => sections(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such section') })()
    const bots = () => new Set(ctx.agents.list().filter((a) => !a.isMain).map((a) => a.id))

    app.get('/api/sections', (c) => c.json(state(ctx)))

    app.post('/api/sections', async (c) => {
      const b = z.object({ ...fields, memberIds: ids }).partial().parse(await c.req.json())
      const ok = bots()
      for (const m of b.memberIds ?? []) if (!ok.has(m)) throw new HttpError(400, `Unknown Bot ${m}`)
      const s: Section = { id: uid(), name: b.name ?? 'New section', color: b.color ?? 'blue', collapsed: false, instructions: b.instructions ?? '', createdAt: Date.now() }
      const before = state(ctx).layout
      sections(ctx).put(s)
      for (const m of b.memberIds ?? []) ctx.agents.update(m, { sectionId: s.id })
      const first = b.memberIds?.find((m) => before.order.includes(m))
      writeLayout(ctx, { ...before, order: before.order.map((id) => (id === first ? s.id : id)), members: { ...before.members, [s.id]: b.memberIds ?? [] } })
      announce(ctx)
      return c.json(s, 201)
    })

    // Registered before /:id so "layout" is never read as an id.
    app.put('/api/sections/layout', async (c) => {
      const b = z.object({ order: ids, pins: ids, members: z.record(ids) }).parse(await c.req.json())
      const ok = bots(), secs = new Set(sections(ctx).list().map((s) => s.id))
      const unknown = [...b.pins, ...Object.values(b.members).flat()].find((i) => !ok.has(i)) ?? b.order.find((i) => !ok.has(i) && !secs.has(i)) ?? Object.keys(b.members).find((i) => !secs.has(i))
      if (unknown) throw new HttpError(400, `Unknown id ${unknown}`)
      const member = Object.values(b.members).flat()
      const dup = member.find((id, i) => member.indexOf(id) !== i) ?? member.find((id) => b.order.includes(id))
      if (dup) throw new HttpError(400, `${dup} is in two places`)
      const home = new Map(Object.entries(b.members).flatMap(([sid, l]) => l.map((id) => [id, sid] as const)))
      for (const a of ctx.agents.list()) {
        if (a.isMain) continue
        const want = home.get(a.id)
        if (want !== a.sectionId) ctx.agents.update(a.id, { sectionId: want ?? null })
      }
      writeLayout(ctx, { order: b.order, pins: b.pins, members: b.members })
      return c.json(announce(ctx))
    })

    app.patch('/api/sections/:id', async (c) => {
      const s = section(c.req.param('id'))
      const next = { ...s, ...z.object(fields).partial().parse(await c.req.json()) }
      sections(ctx).put(next)
      announce(ctx)
      return c.json(next)
    })

    app.delete('/api/sections/:id', (c) => {
      const s = section(c.req.param('id'))
      const lay = state(ctx).layout
      const mine = lay.members[s.id] ?? []
      // Ungroup (default) keeps the section's files: they move to the main Bot, else the first member Bot. Only ?files=delete deletes them.
      let deletedFiles = 0, movedFiles = 0
      let movedTo: { id: string; name: string } | undefined
      if (c.req.query('files') === 'delete') {
        for (const f of files(ctx).list(s.id)) deletedFiles += purgeFile(ctx, f.id) ? 1 : 0
      } else {
        const mine0 = files(ctx).list(s.id)
        if (mine0.length) {
          const bot = ctx.agents.list().find((a) => a.isMain) ?? mine.map((m) => ctx.agents.get(m)).find((a) => a?.kind === 'bot') ?? ctx.agents.ensureMain()
          for (const { ownerKind: _o, ...f } of mine0) {
            files(ctx).put({ ...f, agentId: bot.id })
            ctx.hub.publish('canvas', { type: 'updated', id: f.id, version: f.version })
            movedFiles++
          }
          movedTo = { id: bot.id, name: bot.name }
        }
      }
      for (const m of mine) ctx.agents.update(m, { sectionId: null })
      sections(ctx).del(s.id)
      diskFiles(ctx).purgeOwner({ id: s.id, shared: true }) // the shared folder goes with the section (its files were moved or deleted above)
      // Members take the section's place in the rail.
      writeLayout(ctx, { ...lay, order: lay.order.flatMap((id) => (id === s.id ? mine : [id])) })
      announce(ctx)
      return c.json({ ok: true, deletedFiles, movedFiles, ...(movedTo ? { movedTo } : {}) })
    })
  },
}
export default plugin
