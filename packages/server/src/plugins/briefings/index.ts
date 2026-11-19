import { log } from '../../log.js';
import { z } from 'zod'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { getConfig, preview, setConfig, tick, type State } from './briefings.js'

const time = z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$/)
const bool = z.boolean()
export const schema = z.object({
  agentId: z.string().nullable(),
  morning: z.object({ enabled: bool, time, weekdaysOnly: bool, notify: bool, sections: z.object({ calendar: bool, email: bool, tasks: bool, routines: bool, inbox: bool }) }),
  meetings: z.object({ enabled: bool, leadMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30)]), notify: bool, related: bool }),
})

let running: AbortController | undefined // the tick in flight, doubles as the busy flag

const briefings: PluginManifest = {
  id: 'briefings',
  name: 'Briefings',
  icon: 'clock',
  version: '1.0.0',
  description: 'A morning digest and a card before each meeting',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  defaultEnabled: false,
  collections: ['briefings_config'],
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
    app.post('/api/briefings/preview', async (c) => {
      const { kind } = z.object({ kind: z.enum(['morning', 'meeting']) }).parse(await c.req.json().catch(() => ({})))
      return c.json({ text: await preview(ctx, kind) })
    })
  },
}
export default briefings
