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
  defaultEnabled: false, // off until the owner adds it from Apps; the old one-time grant to every Bot is gone
}
export default deck
