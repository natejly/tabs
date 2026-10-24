import { log } from '../../log.js';
import { DEFAULT_PROACTIVITY, type Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'
import type { PluginManifest, WidgetType } from '../types.js'

type Phase = 'asked' | 'offered' | 'done' | 'skipped'
interface Row { id: string; state: Phase; at: number }
interface Summary { role: string; tasks: string; scope: string; checkInMinutes?: number }
const rows = (ctx: Ctx) => ctx.store<Row>('botintro')
/** An interview nobody answered stops riding along after this long. */
const ASK_TTL = 7 * 86_400_000
const asking = (ctx: Ctx, id: string): boolean => { const r = rows(ctx).get(id); return r?.state === 'asked' && Date.now() - r.at < ASK_TTL }
const setState = (ctx: Ctx, id: string, state: Phase) => rows(ctx).put({ id, state, at: Date.now() })

/** Instructions this long already say what the Bot is for: offer the interview instead of starting it. */
const LONG_INSTRUCTIONS = 200
const OPEN = '<!-- botintro -->'
const CLOSE = '<!-- /botintro -->'

const clip = (v: unknown, name: string, max: number): string => {
  const s = str(v, name).trim()
  if (!s || s.length > max) throw new Error(`"${name}" must be 1-${max} characters`)
  return s
}
const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('data must be an object')
  return v as Record<string, unknown>
}
const minutes = (v: unknown): number | undefined => {
  if (v === undefined) return undefined
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 10080) throw new Error('"checkInMinutes" must be a whole number of minutes, 0-10080')
  return v
}
const parseSummary = (v: unknown): Summary => {
  const d = rec(v)
  const m = minutes(d.checkInMinutes)
  return { role: clip(d.role, 'role', 32), tasks: clip(d.tasks, 'tasks', 2000), scope: clip(d.scope, 'scope', 2000), ...(m === undefined ? {} : { checkInMinutes: m }) }
}
const parseOffer = (v: unknown) => {
  const d = rec(v)
  return { title: clip(d.title, 'title', 200), ...(d.body ? { body: clip(d.body, 'body', 2000) } : {}) }
}

/** Replace the marked section (never duplicate it); text outside it is kept. */
export function upsertSection(instructions: string, s: Pick<Summary, 'role' | 'tasks' | 'scope'>): string {
  const block = `${OPEN}\n## Role\n${s.role}\n## Tasks\n${s.tasks}\n## Scope\n${s.scope}\n${CLOSE}`
  const at = instructions.indexOf(OPEN)
  const end = instructions.indexOf(CLOSE, at)
  if (at < 0 || end < 0) return instructions.trim() ? `${instructions.trimEnd()}\n\n${block}` : block
  return instructions.slice(0, at) + block + instructions.slice(end + CLOSE.length)
}

const appsOf = (ctx: Ctx, agent: Agent) => ctx.plugins.activeFor(agent).filter((m) => m.id !== 'core' && m.tools.length && m.suggestable !== false && !m.hidden)

function startInterview(ctx: Ctx, agentId: string): void {
  setState(ctx, agentId, 'asked')
  // hidden: the Bot speaks first, no owner message in the chat. The briefing is the `context` block below (while state is 'asked').
  void ctx.loop.sendPrompt({ agentId, messageId: uid(), text: '[Boathouse] You were just created. Begin the setup conversation now.', initiator: 'agent', hidden: true })
    .catch((e) => log.error('botintro', `[botintro] start failed: ${e instanceof Error ? e.message : e}`))
}

const interviewBrief = (ctx: Ctx, agent: Agent): string => {
  const apps = appsOf(ctx, agent).map((m) => m.name)
  return [
    'You were just created and are getting set up with your owner.',
    `Your name: ${agent.name}. Your instructions so far: ${agent.instructions.trim() || '(none)'}. Apps you can use: ${apps.join(', ') || '(none yet)'}.`,
    'If you have not introduced yourself yet, speak first: a warm 2-4 sentence intro of what you can help with, based on your name, instructions and apps. Then ask in plain text about your role and the main tasks you should handle.',
    'Ask the scope questions with ask_owner choice cards, one at a time, each at most 6 options. Each card already offers a free-text "Other", so never add an "other" option yourself:',
    `- which accounts/tools you may use: multi: true, since several can apply (options from your apps: ${apps.slice(0, 6).join(', ') || 'none'}). Use multi: true wherever several answers make sense`,
    '- how proactive to be (single pick: only when asked / suggest things / act on your own within limits)',
    '- how often to check in (single pick: never / daily / a few times a day / hourly)',
    'An answer arrives as a message like [Answered "title"] label1, label2, Other: text. If the owner dismisses a question, skip it, use a sensible default (ask less, check in never) and do not ask it again.',
    'The owner may answer in chat in free text instead; accept that.',
    'Once you have answers, call propose_bot_profile (role: one line, max 32 characters; checkInMinutes 0 = never). The owner confirms or edits it on a card.',
  ].join('\n')
}

const proposeProfile: ToolDef = {
  name: 'propose_bot_profile',
  description: 'Show the owner a card summarising your role, tasks and scope to confirm or edit and save to your profile. Call it once the setup questions are answered.',
  properties: {
    role: S('One-line role, max 32 characters'),
    tasks: S('The main tasks you handle'),
    scope: S('Which accounts/tools you may use, how proactive to be'),
    checkInMinutes: { type: 'number', description: 'Check-in interval in minutes; 0 = never. Omit if not discussed.' },
  },
  required: ['role', 'tasks', 'scope'],
  when: (ctx, agent) => asking(ctx, agent.id),
  summary: (i) => `Propose profile: ${String(i.role ?? '')}`,
  async run(i, c) {
    const d = parseSummary({ role: i.role, tasks: i.tasks, scope: i.scope, ...(i.checkInMinutes === undefined ? {} : { checkInMinutes: i.checkInMinutes }) })
    const when = d.checkInMinutes === undefined ? '' : d.checkInMinutes ? ` Check in every ${d.checkInMinutes} min.` : ' No check-ins.'
    const posted = c.widget('botintro.summary', d, `Role: ${d.role}. Tasks: ${d.tasks}. Scope: ${d.scope}.${when} Reply to confirm or change.`)
    return posted ? 'Shown; the owner will confirm or edit.' : 'No card was shown (no owner view here). Summarise in plain text and ask them to confirm.'
  },
}

const widgets: Record<string, WidgetType> = {
  'botintro.offer': {
    parse: parseOffer,
    actions: {
      start: { run: async (ctx, w) => (startInterview(ctx, w.agentId), { state: 'done', note: 'Started' }) },
      dismiss: { run: async (ctx, w) => (setState(ctx, w.agentId, 'skipped'), { state: 'done', note: 'Skipped' }) },
    },
  },
  'botintro.summary': {
    parse: parseSummary,
    actions: {
      save: {
        input: { role: { type: 'string', max: 32 }, tasks: { type: 'string', max: 2000 }, scope: { type: 'string', max: 2000 } },
        async run(ctx, w, input) {
          const d = w.body.data as Summary
          const pick = (k: 'role' | 'tasks' | 'scope') => (typeof input[k] === 'string' && input[k].trim()) || d[k] // owner edits win; missing falls back to the stored data
          const s = { role: pick('role'), tasks: pick('tasks'), scope: pick('scope') }
          const a = ctx.agents.get(w.agentId)
          if (!a) throw new Error('No such Bot')
          const pro = a.proactivity ?? DEFAULT_PROACTIVITY
          ctx.agents.update(a.id, {
            role: s.role, roleBy: 'owner', instructions: upsertSection(a.instructions, s),
            ...(d.checkInMinutes === undefined ? {} : { proactivity: { ...pro, heartbeat: { enabled: d.checkInMinutes > 0, everyMinutes: d.checkInMinutes > 0 ? d.checkInMinutes : pro.heartbeat.everyMinutes } } }),
          })
          setState(ctx, a.id, 'done')
          return { state: 'done', note: 'Saved to profile' }
        },
      },
      dismiss: { run: async (ctx, w) => (setState(ctx, w.agentId, 'done'), { state: 'done', note: 'Not saved' }) },
    },
  },
}

const botintro: PluginManifest = {
  id: 'botintro',
  name: 'Bot setup',
  icon: 'sparkles',
  version: '1.0.0',
  description: 'A new Bot introduces itself and asks how you want it to work',
  tools: [proposeProfile],
  hot: [], // propose_bot_profile has `when`: it follows the cache breakpoint
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  alwaysOn: true, // works for every Bot whatever its app list (widget actions require the plugin to be on for the Bot)
  collections: ['botintro'],
  widgets,
  // 'asked' expires after ASK_TTL, so an unanswered interview stops adding its brief and tool.
  context: (ctx, agent) => (asking(ctx, agent.id) ? interviewBrief(ctx, agent) : undefined),
  contextInfo: () => ({ label: 'Bot setup', group: 'plugin' }),
  onAgentCreate: (ctx, agent, input) => {
    if (rows(ctx).get(agent.id)) return // at most once per Bot
    if ((input.instructions ?? '').trim().length >= LONG_INSTRUCTIONS) {
      setState(ctx, agent.id, 'offered')
      ctx.tx.add(agent.id, agent.currentSessionId, {
        kind: 'widget', pluginId: 'botintro', type: 'botintro.offer', state: 'active',
        data: { title: 'Want me to ask a few setup questions?', body: 'Your instructions already say a lot. I can still ask about scope, how proactive to be and how often to check in.' },
        fallback: 'Want me to ask a few setup questions about my role, scope and check-ins? Open this chat in the app to start.',
      })
    } else startInterview(ctx, agent.id)
  },
  onAgentDelete: (ctx, id) => void rows(ctx).del(id),
}
export default botintro
