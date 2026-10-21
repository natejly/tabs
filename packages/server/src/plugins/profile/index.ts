import { S, str } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'

const profile: PluginManifest = {
  id: 'profile',
  name: 'About you',
  icon: 'users',
  version: '1.0.0',
  description: 'Suggest lasting facts about the owner for the shared About-you profile',
  tools: [
    {
      name: 'profile_suggest',
      description: 'Suggest one line for the owner\'s shared "About you" profile (every Bot sees it). The owner must accept; nothing is applied until they do.',
      properties: { text: S('One line, max 300 characters, e.g. "Lives in Lisbon (WET time zone)"'), why: S('Why this is a lasting fact worth sharing') },
      required: ['text', 'why'],
      parentOnly: true,
      summary: (i) => `Suggest for About you: ${i.text}`,
      async run(i, c) {
        const s = c.ctx.suggestions.create(c.t, c.turn, { kind: 'profile', text: str(i.text, 'text').trim() }, str(i.why, 'why'))
        return `Suggested to the owner: ${s.title}. They will accept or dismiss it; don't ask again.`
      },
    },
  ],
  hot: ['profile_suggest'],
  outbound: [],
  defaultEnabled: true,
  suggestable: false,
  guide: '- profile_suggest: If you learn a lasting basic fact about the owner that every Bot should know (name, location, family, job, stable preferences), call profile_suggest. Don\'t suggest one-off or sensitive details.',
}
export default profile
