import { kvGet, kvSet } from '../../db.js'
import type { PluginManifest } from '../types.js'
import { deckTools } from './tools.js'

const deck: PluginManifest = {
  id: 'deck',
  name: 'Decks',
  icon: 'file',
  version: '1.0.0',
  description: 'Build, check and preview PowerPoint decks in a private sandbox, no computer needed',
  tools: deckTools,
  hot: [],
  outbound: [],
  suggestable: false,
  listed: true,
  defaultEnabled: true,
  // Once: existing Bots have an explicit plugin list, so defaultEnabled would never reach them. A later per-Bot disable sticks.
  migrate: (ctx) => {
    if (kvGet(ctx.db, 'deck.given')) return
    for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('deck')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'deck'] })
    kvSet(ctx.db, 'deck.given', '1')
  },
}
export default deck
