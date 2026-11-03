import type { Entry } from '@boathouse/protocol'
import type { PluginManifest } from '../types.js'
import { cleanLine, Narrator, pickModel, SCHEMA, SYSTEM } from './narrator.js'

/** Simple chat's live activity line. Not Bot-facing: it only listens to the hub and publishes transient `activity` events. */
const activity: PluginManifest = {
  id: 'activity',
  halt: () => 0, // start() subscribes to events for status lines; a late summary is cosmetic (open question: in-flight summarize review is not aborted)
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
        if (!ctx.hub.activityViewers) return undefined // nobody watching (Dev mode, or no client): no paid call
        const s = ctx.settings.get()
        const agent = ctx.agents.get(agentId)
        const model = agent && pickModel(s.activity, ctx.settings.modelFor(agent), s.reviewerModel)
        if (!model) return undefined
        const r = (await ctx.claude.review({ model, system: SYSTEM, user: ctx.vault?.scrubAll?.(prompt) ?? prompt, schema: SCHEMA, agentId, source: 'activity' })) as { line?: unknown }
        return cleanLine(r?.line)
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
      else if (b.kind === 'tool_call') n.tool(e.agentId, e.entryId, b.name, b.input)
      else if (b.kind === 'approval') n.approval(e.agentId, b.approvalId, b.status === 'pending')
    })
    return () => (off(), n.stop())
  },
}
export default activity
