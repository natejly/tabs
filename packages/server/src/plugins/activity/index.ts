import type { Entry } from '@boathouse/protocol'
import { CtxWeakMap } from '../../rawctx.js'
import type { PluginManifest } from '../types.js'
import { cleanLine, Narrator, pickModel, SCHEMA, SYSTEM } from './narrator.js'

/** In-flight summary calls per ctx; halt() may get a scoped ctx, hence CtxWeakMap. */
const inflight = new CtxWeakMap<Set<AbortController>>()

/** Simple chat's live activity line. Not Bot-facing: it only listens to the hub and publishes transient `activity` events. */
const activity: PluginManifest = {
  id: 'activity',
  // Stop all aborts the in-flight summary (a paid call); an aborted one publishes nothing and the narrator counts it as a failed call.
  halt: (ctx) => { const set = inflight.get(ctx); let n = 0; if (set) for (const a of set) if (!a.signal.aborted) (a.abort(), n++); return n },
  name: 'Live activity',
  icon: 'sparkle',
  version: '1.0.0',
  description: 'A one-line status while a Bot works',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  start(ctx) {
    const n = new Narrator({
      publish: (agentId, line) => ctx.hub.publish('activity', { agentId, line }),
      async summarize(agentId, prompt) {
        const s = ctx.settings.get()
        if (s.halted || !ctx.hub.activityViewers) return undefined // Stop all: no new paid call; else nobody watching (Dev mode, or no client)
        const agent = ctx.agents.get(agentId)
        const model = agent && pickModel(s.activity, ctx.settings.modelFor(agent), s.reviewerModel)
        if (!model) return undefined
        const ac = new AbortController(), set = inflight.get(ctx) ?? new Set<AbortController>()
        inflight.set(ctx, set); set.add(ac)
        try {
          const r = (await ctx.claude.review({ model, system: SYSTEM, user: ctx.vault?.scrubAll?.(prompt) ?? prompt, schema: SCHEMA, agentId, source: 'activity', signal: ac.signal })) as { line?: unknown }
          return ac.signal.aborted ? undefined : cleanLine(r?.line) // a reply that raced the abort is dropped too
        } finally { set.delete(ac) }
      },
    })
    const off = ctx.hub.subscribe((ch, p) => {
      if (ch === 'agent') {
        if ((p as { status: string }).status === 'idle') n.end((p as { id: string }).id)
        return
      }
      if (ch !== 'entry' || !ctx.settings.get().activity.enabled || !ctx.hub.activityViewers) return
      const e = p as Entry, b = e.body
      if (b.kind === 'thinking') n.thinking(e.agentId, b.summary)
      else if (b.kind === 'tool_call') n.tool(e.agentId, e.entryId, b.name, b.input, b.status)
      else if (b.kind === 'approval') n.approval(e.agentId, b.approvalId, b.status === 'pending')
    })
    return () => (off(), n.stop())
  },
}
export default activity
