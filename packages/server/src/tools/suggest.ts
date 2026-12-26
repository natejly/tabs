import type { SuggestionPayload } from '@boathouse/protocol'
import { S, str, type ToolDef } from './types.js'

const opt = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const list = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)

function payloadOf(i: Record<string, unknown>): SuggestionPayload {
  const kind = str(i.kind, 'kind')
  switch (kind) {
    case 'integration':
      return { kind, pluginId: str(i.pluginId, 'pluginId') }
    case 'agent':
      return { kind, name: str(i.name, 'name'), instructions: str(i.instructions, 'instructions'), ...(opt(i.color) ? { color: opt(i.color) } : {}), ...(list(i.plugins) ? { plugins: list(i.plugins) } : {}) }
    case 'crew':
    case 'group_chat': // the old name
      return { kind: 'crew' as const, name: str(i.name, 'name'), memberIds: list(i.memberIds) ?? [] }
    case 'skill':
      return { kind, name: str(i.name, 'name'), description: str(i.description, 'description'), body: str(i.body, 'body') }
    case 'routine':
      return { kind, name: str(i.name, 'name'), prompt: str(i.prompt, 'prompt'), cron: str(i.cron, 'cron') }
    default:
      throw new Error('suggest failed because "kind" must be integration, agent, crew, skill or routine.')
  }
}

export const suggestTools: ToolDef[] = [
  {
    name: 'suggest',
    description:
      'Propose something to the owner as a one-line card they can Accept or Dismiss. Nothing happens until they accept. Kinds: integration {pluginId} (a plugin from the not-connected list that would clearly beat what you can do now; one that needs connecting shows a one-tap Connect card instead), agent {name, instructions, color?, plugins?} (a new Bot), crew {name, memberIds} (a group of Bots with a shared brief and one thread; existing Bot ids, or "new:<name>" for an agent you suggested in the same turn), skill {name, description, body}, routine {name, prompt, cron}. Always give a short reason. At most 2 open suggestions; do not repeat one.',
    properties: {
      kind: { type: 'string', enum: ['integration', 'agent', 'crew', 'skill', 'routine'] },
      reason: S('One short sentence: why this helps the owner'),
      pluginId: S('integration: plugin id'),
      name: S('agent / crew / skill / routine: name'),
      instructions: S('agent: the new Bot\'s instructions'),
      color: S('agent: optional hex color'),
      plugins: { type: 'array', items: { type: 'string' }, description: 'agent: plugin ids to enable (default: every plugin; connected apps are always included)' },
      memberIds: { type: 'array', items: { type: 'string' }, description: 'crew: Bot ids or "new:<name>"' },
      description: S('skill: when to use it (one or two sentences)'),
      body: S('skill: the full instructions (markdown)'),
      prompt: S('routine: what to do each time'),
      cron: S('routine: 5-field cron expression'),
    },
    required: ['kind', 'reason'],
    parentOnly: true,
    summary: (i) => `Suggest ${i.kind}`,
    async run(i, c) {
      const p = payloadOf(i)
      const shown = p.kind === 'integration' ? (() => { const m = c.ctx.plugins.get(p.pluginId); return m ? c.ctx.plugins.showConnect(c.t, m, { source: c.source, suggest: true }) : undefined })() : undefined
      if (shown) return shown
      const s = c.ctx.suggestions.create(c.t, c.turn, p, str(i.reason, 'reason'))
      return `Suggested to the owner: ${s.title}. They will accept or dismiss it; don't ask again.`
    },
  },
  {
    name: 'skill_propose',
    description: 'Propose a reusable skill (instructions you wrote from experience) for the owner to review. They see the full text; it is only installed if they accept. name: lowercase letters, digits, hyphens.',
    properties: { name: S('Skill name, e.g. weekly-report'), description: S('When to use this skill'), body: S('Full instructions in markdown'), reason: S('Why this is worth keeping') },
    required: ['name', 'description', 'body'],
    parentOnly: true,
    summary: (i) => `Propose skill ${i.name}`,
    async run(i, c) {
      const s = c.ctx.suggestions.create(c.t, c.turn, payloadOf({ ...i, kind: 'skill' }), typeof i.reason === 'string' ? i.reason : 'Reusable instructions worth keeping')
      return `Proposed to the owner: ${s.title}. It is only installed if they accept.`
    },
  },
]
