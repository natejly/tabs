import { log } from '../../log.js';
import { z } from 'zod'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { getConfig, preview, setConfig, tick, type State } from './briefings.js'
import { gather, seedBrief } from './brief.js'

const bool = z.boolean()
export const schema = z.object({
  agentId: z.string().nullable(),
  meetings: z.object({ enabled: bool, leadMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30)]), notify: bool, related: bool }),
})

let running: AbortController | undefined // the tick in flight, doubles as the busy flag

const briefings: PluginManifest = {
  id: 'briefings',
  name: 'Briefings',
  icon: 'clock',
  version: '1.0.0',
  description: 'The daily brief routine and a card before each meeting',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  defaultEnabled: false,
  collections: ['briefings_config'],
  // The daily brief is a routine on the main Bot; this hook feeds it its data (see brief.ts).
  routineFeed: (ctx, r, now) => gather(ctx, r, now),
  booted: (ctx) => seedBrief(ctx),
  halt: () => { if (!running || running.signal.aborted) return 0; running.abort(); return 1 }, // in-flight tick must not post after Stop all
  start(ctx) {
    const st: State = { fetchedAt: 0, events: [] }
    const t = setInterval(() => {
      if (running) return
      const ac = running = new AbortController()
      tick(ctx, Date.now(), st, undefined, ac.signal).catch((e) => log.error('briefings', `[briefings] ${e instanceof Error ? e.message : e}`)).finally(() => { running = undefined })
    }, 60_000)
    t.unref()
    return () => clearInterval(t)
  },
  routes: (app, ctx) => {
    app.get('/api/briefings/config', (c) => c.json(getConfig(ctx)))
    app.put('/api/briefings/config', async (c) => {
      const b = schema.parse(await c.req.json().catch(() => ({})))
      if (b.agentId && ctx.agents.get(b.agentId)?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
      setConfig(ctx, b)
      return c.json(b)
    })
    app.post('/api/briefings/preview', async (c) => c.json({ text: await preview(ctx) }))
  },
}
export default briefings
