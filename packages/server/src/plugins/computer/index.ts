import type { BoxResponse } from '@grokbot/protocol'
import { loadConfig } from '../../config.js'
import { HttpError } from '../../util.js'
import type { Browser } from '../../slots.js'
import type { PluginManifest } from '../types.js'
import { createDockerBox } from './docker.js'
import { boxTools } from './tools.js'

// ponytail: boxImage is read once at module load (GROKBOT_BOX_IMAGE env); per-ctx cfg.boxImage is not consulted.
const docker = createDockerBox(loadConfig().boxImage)

/** Stub until the box browser lands. */
const boxBrowser: Browser = { ensure: async () => 'unavailable', cdp: async () => null, onStart: () => () => {} }

const computer: PluginManifest = {
  id: 'computer',
  name: "Bot's computer",
  icon: 'terminal',
  version: '1.0.0',
  description: "Shell and files on the Bot's own Linux computer",
  tools: boxTools,
  hot: ['box_shell', 'box_read_file', 'box_write_file', 'box_list_directory'],
  outbound: [],
  defaultEnabled: true,
  requires: 'box',
  consumes: ['sandbox'],
  provides: [
    { slot: 'sandbox', id: 'docker', label: 'Docker (local)', description: 'A Linux container on this computer', impl: docker },
    { slot: 'browser', id: 'box', label: "Chromium in the Bot's computer", impl: boxBrowser },
  ],
  // ponytail: resets the Bot's chosen sandbox only; a box left on another provider after a switch is not reaped.
  onAgentDelete: (ctx, id) => {
    const agent = ctx.agents.get(id)
    if (agent?.kind === 'bot') void Promise.resolve().then(() => ctx.slots.get('sandbox', { agent }).reset(id)).catch(() => {})
  },
  routes(app, ctx) {
    const answer = async (id: string, reset: boolean): Promise<BoxResponse> => {
      const agent = ctx.agents.get(id)
      const provider = ctx.slots.chosen('sandbox', agent)
      if (reset) {
        if (agent?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
        const box = ctx.slots.get('sandbox', { agent })
        await box.reset(id)
        return { state: await box.state(id), provider, label: box.label(id) }
      }
      if (agent?.kind !== 'bot') return { state: 'absent', provider, label: '' }
      if (ctx.slots.status('sandbox', { agent }).state !== 'ready') return { state: 'unavailable', provider, label: '' }
      const box = ctx.slots.get('sandbox', { agent })
      return { state: await box.state(id), provider, label: box.label(id) }
    }
    app.get('/api/agents/:id/box', async (c) => c.json(await answer(c.req.param('id'), false)))
    app.post('/api/agents/:id/box/reset', async (c) => c.json(await answer(c.req.param('id'), true)))
  },
}
export default computer
