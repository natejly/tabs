import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { WidgetType } from '../types.js'
import { confirmLink } from './automove.js'
import { linkSoon } from './autolink.js'
import { listCodeMachines } from './machines.js'

/** `data` of the `claude-code.link-machine` card (T3's link-a-machine request). The server wrote every field from its own machine list; the Bot's `reason` is plain text, cut. */
export interface LinkMachineData { machineId: string; label: string; platform: string; reason: string; state: 'asked' | 'linking' | 'dismissed' }

/** The computers a Bot may ask about: not this server's own, not one already linked to its own Tabs server. */
export const linkable = (ctx: Ctx) => listCodeMachines(ctx).machines.filter((m) => !m.server && !m.id.startsWith('peer:') && !m.peerId)

/**
 * `request_link_machine`: a Bot that wants a coding session on another computer asks the owner to link it. This only raises a card. The owner's click on the card (an owner-only action, so no Bot
 * and no paired phone can press it) gives the same one-time yes as Settings > Connections > Computers; pairing itself is that existing flow (autolink.ts). Nothing here pairs, moves or starts anything.
 */
export const linkMachineTool: ToolDef = {
  name: 'request_link_machine',
  readOnly: true,
  parentOnly: true,
  description: 'Ask the owner to link another computer to Tabs so coding sessions can run on it. This only shows the owner a card; you cannot link a computer yourself and the answer does not come back to you. Call code_status or start a session later to see whether the computer is available.',
  properties: { machine: S('The computer: its name or id, as listed by the code tool'), reason: S('Why you want it (one sentence, shown on the card)') },
  required: ['machine'],
  summary: (i) => `Ask to link ${String(i.machine ?? 'a computer').slice(0, 60)}`,
  async run(i, c) {
    const want = str(i.machine, 'machine').trim().toLowerCase()
    const m = linkable(c.ctx).find((x) => x.id.toLowerCase() === want || x.label.toLowerCase() === want)
    if (!m) throw new Error(`No unlinked computer called "${str(i.machine, 'machine').slice(0, 60)}". ${linkable(c.ctx).length ? `Unlinked: ${linkable(c.ctx).map((x) => x.label).join(', ')}.` : 'Every connected computer is already linked, or none is connected.'}`)
    const data: LinkMachineData = { machineId: m.id, label: m.label, platform: m.platform, reason: typeof i.reason === 'string' ? i.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '', state: 'asked' }
    c.widget('claude-code.link-machine', data, `Asked the owner to link ${m.label}.`)
    return `Asked the owner to link ${m.label} (a card in the chat). You cannot link it yourself; carry on without it.`
  },
}

export const linkMachineWidget: WidgetType = {
  parse(v) {
    const d = v as Partial<LinkMachineData>
    if (!d || typeof d.machineId !== 'string' || typeof d.label !== 'string') throw new Error('Invalid link-machine card')
    return { machineId: d.machineId.slice(0, 200), label: d.label.slice(0, 80), platform: typeof d.platform === 'string' ? d.platform.slice(0, 20) : '', reason: typeof d.reason === 'string' ? d.reason.slice(0, 300) : '', state: d.state === 'linking' || d.state === 'dismissed' ? d.state : 'asked' } satisfies LinkMachineData
  },
  actions: {
    // Owner click only: the same one-time yes as Settings > Connections (routes.machines.ts confirm-link), then the background link.
    link: {
      ownerOnly: true,
      async run(ctx, w) {
        const d = w.body.data as LinkMachineData
        const m = linkable(ctx).find((x) => x.id === d.machineId)
        if (!m) throw new HttpError(409, `${d.label} is not available to link (offline, or already linked)`)
        confirmLink(ctx, m.id)
        linkSoon(ctx, [m])
        return { data: { ...d, state: 'linking' }, state: 'done', note: `Linking ${d.label}` }
      },
    },
    dismiss: { run: async (_c, w) => ({ data: { ...(w.body.data as LinkMachineData), state: 'dismissed' }, state: 'done', note: 'Not now' }) },
  },
}
