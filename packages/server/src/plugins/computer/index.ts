import { boxTools } from '../../tools/box.js'
import type { ToolDef, TurnState } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { deliveredIn, deliverTool } from './deliver.js'
import { offer, parseScan, scanScript } from './detect.js'
import { computerWidgets, plainName } from './widgets.js'

/** Turns that ran a box tool: only those can have left files behind, so only those pay for the end-of-turn scan. */
const usedBox = new WeakSet<TurnState>()
const marked = (t: ToolDef): ToolDef => ({ ...t, run: (i, c) => (usedBox.add(c.turn), t.run(i, c)) })

const SHORT = (names: string[]) => (names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', '))

const computer: PluginManifest = {
  id: 'computer',
  name: "Bot's computer",
  icon: 'terminal',
  version: '1.1.0',
  description: "Shell and files on the Bot's own Linux computer, and delivering what it makes to you",
  tools: [...boxTools, deliverTool].map(marked),
  hot: ['box_shell', 'box_read_file', 'box_write_file', 'box_list_directory', 'deliver'],
  outbound: [],
  defaultEnabled: true,
  requires: 'box',
  widgets: computerWidgets,
  guide: "Files you make in your computer are invisible to the owner until you call deliver. When you finish something the owner asked for, deliver it. Don't just say where it is.",
  /** Quiet card for files the Bot made but did not deliver. One find, no daemon; skipped when the box is not running. */
  async turnEnd(ctx, t, turn, { finalText, startedAt, signal }) {
    const id = t.agent.id
    if (!usedBox.has(turn)) return
    if ((await ctx.box.state(id)) !== 'running' || !ctx.plugins.idsFor(t.agent).includes('files')) return
    const r = await ctx.box.exec(id, scanScript((Date.now() - startedAt) / 1000), { timeoutSec: 15, signal })
    const found = offer(parseScan(r.output), finalText, deliveredIn(turn))
    if (!found.length) return
    const files = found.map((f) => ({ path: f.path, name: plainName(f.path.split('/').pop()!), size: f.size }))
    const source = [...turn.sources][0]
    const data = { bot: t.agent.name, files, ...(source ? { source } : {}) }
    const n = files.length
    const fallback = `${n} new file${n === 1 ? '' : 's'} in ${t.agent.name}'s computer: ${SHORT(files.map((f) => f.name))}`
    ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId: 'computer', type: 'computer.newfiles', data: computerWidgets['computer.newfiles']!.parse(data), fallback, state: 'active' }, t.author)
  },
}
export default computer
