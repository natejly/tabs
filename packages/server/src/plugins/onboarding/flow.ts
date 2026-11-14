import { BLADE_COLORS, ONBOARDING_STEPS, PROVIDER_IDS, type Agent, type AgentInput, type AvatarSpec, type MateColor, type MateShape, type OnboardingStep, type AnyProviderId, type ProviderId } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Finding } from '../health/check.js'
import { providerOf, tierModel } from '../../providers/models.js'
import { resolveKey } from '../../providers/keys.js'

export const STEPS = ['gmail', 'calendar', 'claude', 'model', 'defaults', 'templates', 'phone', 'tasks'] as const
export type Step = (typeof STEPS)[number]
export const VERIFY: readonly Step[] = ['gmail', 'calendar', 'claude', 'model']
const isStep = (s: string): s is Step => (STEPS as readonly string[]).includes(s)

export const AUTONOMY_LABEL = 'Act on its own'
export const NOTIFY_LABEL = 'On'

export const COPY: Record<Step, { title: string; body: string }> = {
  gmail: { title: 'Connect Gmail', body: 'Sign in so this Bot can read and draft mail. Check runs the connection health check.' },
  calendar: { title: 'Connect Calendar', body: 'Sign in so this Bot can see your schedule. Check runs the connection health check.' },
  claude: { title: 'Claude CLI', body: 'Boathouse looks for the claude command, or the bundled Claude Code binary.' },
  model: { title: 'Model API key', body: 'Add a key for the provider this model uses, or check a key already on this computer.' },
  defaults: { title: 'Defaults', body: 'One tap sets the model, autonomy, and notifications. Change them later in Settings.' },
  templates: { title: 'Starter templates', body: 'Add another Bot from a preset, or skip.' },
  phone: { title: 'Phone access (Tailscale)', body: '' },
  tasks: { title: 'Try one of these', body: 'Only tasks this Bot can do with the tools that are actually connected.' },
}

const mate = (shape: MateShape, color: MateColor): AvatarSpec => ({ glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'ink' }, mate: { shape, color } })
const CORE = ['computer', 'mac', 'code'] // the Core sections every starter gets, as before

/**
 * Starter Bots for the first-run crew step. Ids are stable (the desktop picks by id); names are the characters'.
 * Every starter gets the Core sections (computer, mac, code); the rest is what its job needs, in plain words.
 */
export const SETUP_TEMPLATES: { id: string; label: string; description: string; input: AgentInput }[] = [
  { id: 'coding', label: 'Clover: Coding', description: 'Writes and fixes code in a git worktree', input: { name: 'Clover', role: 'Writes and fixes code', roleBy: 'auto', instructions: 'Writes and fixes code with Claude Code sessions, each in its own git worktree.', color: BLADE_COLORS.sage, badge: 'code', avatar: mate('flower', 'mint'), avatarBy: 'owner', plugins: ['memory', 'computer', 'mac', 'web', 'files', 'code', 'claude-code'] } },
  { id: 'inbox', label: 'Moss: Inbox', description: 'Reads mail and drafts replies', input: { name: 'Moss', role: 'Inbox helper', roleBy: 'auto', instructions: 'Keeps the inbox tidy: summarize unread email and draft replies. Never send anything without the owner saying so.', color: BLADE_COLORS.rose, badge: 'mail', avatar: mate('blob', 'pink'), avatarBy: 'owner', plugins: ['memory', 'google', 'files', 'web', ...CORE] } },
  { id: 'research', label: 'Kite: Research', description: 'Looks things up and writes them down', input: { name: 'Kite', role: 'Research', roleBy: 'auto', instructions: 'Looks things up on the web, compares sources and writes a short summary that says where each fact came from.', color: BLADE_COLORS.sky, badge: 'research', avatar: mate('triangle', 'sky'), avatarBy: 'owner', plugins: ['memory', 'web', 'retrieval', 'files', 'docs', ...CORE] } },
  { id: 'voice', label: 'Drip: Voice', description: 'Talk out loud and it talks back', input: { name: 'Drip', role: 'Voice helper', roleBy: 'auto', instructions: 'Talks with the owner out loud. Keep replies short and easy to say aloud, and offer to put anything long in a file instead.', color: BLADE_COLORS.coral, avatar: mate('drop', 'coral'), avatarBy: 'owner', plugins: ['memory', 'voice', 'web', 'files', ...CORE] } },
  { id: 'calendar', label: 'Hex: Calendar', description: 'Keeps your week straight', input: { name: 'Hex', role: 'Calendar helper', roleBy: 'auto', instructions: "Keeps the owner's week straight and finds time that works. Uses Google Calendar when it is connected. When it is not, say plainly that Calendar needs to be connected in Apps, and stop there.", color: BLADE_COLORS.butter, badge: 'calendar', avatar: mate('hex', 'butter'), avatarBy: 'owner', plugins: ['memory', 'google', 'files', ...CORE] } },
  { id: 'writing', label: 'Bloom: Writing', description: 'Drafts, edits and tightens text', input: { name: 'Bloom', role: 'Writing helper', roleBy: 'auto', instructions: "Drafts, edits and tightens anything the owner writes. Keep the owner's voice, show changes plainly, and ask before replacing a whole document.", color: BLADE_COLORS.lilac, badge: 'files', avatar: mate('circle', 'lavender'), avatarBy: 'owner', plugins: ['memory', 'docs', 'files', 'web', ...CORE] } },
]

export interface StarterResult { id: string; ok: boolean; agent?: Agent; error?: string }

/** One starter Bot; an existing Bot with the same name is reused so a resumed wizard never duplicates. */
export function startBot(ctx: Ctx, id: string): { agent: Agent; created: boolean } {
  const t = SETUP_TEMPLATES.find((x) => x.id === id)
  if (!t) throw new Error('unknown template')
  const have = ctx.agents.list().find((a) => !a.isMain && a.name === t.input.name)
  if (have) return { agent: have, created: false }
  const skills = (t.input.skills ?? []).filter((n) => ctx.skills.has(n))
  return { agent: ctx.agents.create({ ...t.input, ...(skills.length ? { skills } : {}) }), created: true }
}

/** Several starters at once. Not all-or-nothing: each Bot succeeds or fails alone and the result says which, so the owner keeps the Bots that were made. */
export function startBots(ctx: Ctx, ids: string[]): StarterResult[] {
  return [...new Set(ids)].map((id): StarterResult => {
    try { return { id, ok: true, agent: startBot(ctx, id).agent } } catch (e) { return { id, ok: false, error: e instanceof Error ? e.message : String(e) } }
  })
}

const EMAIL = ['Summarize unread email', 'Draft a reply I can send', 'Find a thread from this week']
const CAL = ['What is on my calendar today', 'Find a time that works', 'Draft an agenda for the next meeting']
const CODE = ['Fix a bug in this repo', 'Explain how this code works', 'Write a test for the change']
const WEB = ['Look this up and summarize it', 'Compare two options for me', 'What changed about this recently']
const FILES = ['Find a note I wrote', 'Summarize a document', 'Turn these notes into a list']
const FALLBACK = ['What can you help me with?', 'Draft a plan for today', 'Remember something about me']

export interface TaskBot { plugins: string[]; connected: string[] }

/** Up to three tasks. A bucket is included only when this Bot has the plugin and the connection check passed. */
export function suggestedTasks(bot: TaskBot): string[] {
  const has = (p: string) => bot.plugins.includes(p)
  const on = (id: string) => bot.connected.includes(id)
  const buckets: string[][] = []
  if (has('google') && on('gmail')) buckets.push(EMAIL)
  if (has('google') && on('calendar')) buckets.push(CAL)
  if ((has('claude-code') || has('code')) && on('claude')) buckets.push(CODE)
  if (has('web') || has('retrieval')) buckets.push(WEB)
  if (has('files') || has('docs')) buckets.push(FILES)
  const out: string[] = []
  for (let i = 0; out.length < 3 && buckets.some((b) => b.length > i); i++) {
    for (const b of buckets) if (b[i] && out.length < 3) out.push(b[i]!)
  }
  return out.length ? out : FALLBACK
}

/** `skipPhone` jumps over the phone step when the server is already on a tailnet address, or the step was already finished. */
export const nextOf = (s: Step, skipPhone = false): Step | 'done' => {
  const i = STEPS.indexOf(s)
  if (i < 0 || i >= STEPS.length - 1) return 'done'
  let n = i + 1
  if (STEPS[n] === 'phone' && skipPhone) n++
  return n >= STEPS.length ? 'done' : STEPS[n]!
}

/** One setup step against the health-check findings. Gmail and Calendar fail closed when nothing is signed in. */
export function stepResult(step: Step, findings: Finding[], linked: boolean): { ok: boolean; detail: string } {
  if (step === 'gmail' || step === 'calendar') {
    if (!linked) return { ok: false, detail: 'Not connected yet.' }
    const hit = findings.find((f) => f.id === step || f.id.startsWith(`${step}:`) || f.id.startsWith('google:') || f.id.startsWith('grant:'))
    return hit ? { ok: false, detail: hit.summary } : { ok: true, detail: 'Connected.' }
  }
  const hit = findings.find((f) => f.id === step)
  return hit ? { ok: false, detail: hit.summary } : { ok: true, detail: 'Ready.' }
}

export function modelLabel(id: string): string {
  if (id.includes('sonnet')) return 'Claude Sonnet'
  if (id.includes('haiku')) return 'Claude Haiku'
  if (id.includes('opus')) return 'Claude Opus'
  if (id.includes('gpt-6.1-sol') || id.includes('gpt-6-sol')) return 'GPT-6 Sol'
  const bare = id.slice(id.indexOf(':') + 1)
  return bare.length > 42 ? `${bare.slice(0, 41)}…` : bare
}

/** The current model when its provider has a key, else the medium model of the first provider that does. */
export function sensibleModel(ctx: Ctx): string {
  const cur = ctx.settings.get().model
  if (resolveKey(ctx, providerOf(cur))) return cur
  for (const p of PROVIDER_IDS) if (resolveKey(ctx, p)) return tierModel(p, 'medium')
  return cur
}

export function providerForModel(ctx: Ctx): AnyProviderId {
  return providerOf(ctx.settings.get().model || 'anthropic:claude')
}

export interface Card {
  step: Step
  title: string
  body: string
  progress: string
  paused?: boolean
  check?: 'pass' | 'fail'
  detail?: string
  provider?: AnyProviderId
  connect?: 'google'
  defaults?: { model: string; autonomy: string; notifications: string }
  templates?: { id: string; label: string; description: string }[]
  tasks?: string[]
}

const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('data must be an object')
  return v as Record<string, unknown>
}

export function parseCard(v: unknown): Card {
  const d = rec(v)
  if (typeof d.step !== 'string' || !isStep(d.step)) throw new Error('step is invalid')
  const step = d.step
  const check = d.check === 'pass' || d.check === 'fail' ? d.check : undefined
  const provider = d.provider === 'anthropic' || d.provider === 'openai' || d.provider === 'fireworks' ? d.provider : undefined
  const templates = Array.isArray(d.templates) ? d.templates.flatMap((t) => {
    if (!t || typeof t !== 'object') return []
    const r = t as Record<string, unknown>
    return typeof r.id === 'string' && typeof r.label === 'string' ? [{ id: r.id, label: r.label, description: typeof r.description === 'string' ? r.description : '' }] : []
  }).slice(0, 8) : undefined
  const tasks = Array.isArray(d.tasks) ? d.tasks.filter((t): t is string => typeof t === 'string').slice(0, 6) : undefined
  const defaults = d.defaults && typeof d.defaults === 'object' ? d.defaults as Card['defaults'] : undefined
  return {
    step,
    title: typeof d.title === 'string' ? d.title.slice(0, 80) : COPY[step].title,
    body: typeof d.body === 'string' ? d.body.slice(0, 400) : COPY[step].body,
    progress: typeof d.progress === 'string' ? d.progress.slice(0, 20) : '',
    ...(d.paused === true ? { paused: true } : {}),
    ...(check ? { check } : {}),
    ...(typeof d.detail === 'string' ? { detail: d.detail.slice(0, 300) } : {}),
    ...(provider ? { provider } : {}),
    ...(d.connect === 'google' ? { connect: 'google' } : {}),
    ...(defaults ? { defaults } : {}),
    ...(templates?.length ? { templates } : {}),
    ...(tasks?.length ? { tasks } : {}),
  }
}

export interface Progress {
  done: boolean
  at: number
  step: Step
  paused: boolean
  skipped: Step[]
  passed: Step[]
  entryId?: string
  /** The phone-access step was finished or skipped. One-time, same store as the other steps. */
  phoneDone?: boolean
  /** First-run wizard: saved position and skipped steps. `wizardStarted` keeps it showing after the first launch. */
  wizardStep?: OnboardingStep
  wizardSkipped?: OnboardingStep[]
  wizardStarted?: boolean
}

export function cardData(ctx: Ctx, st: Progress): Card {
  const n = STEPS.indexOf(st.step) + 1
  const base = { step: st.step, progress: `${n} of ${STEPS.length}` }
  if (st.paused) {
    return { ...base, paused: true, title: 'Setup paused', body: `Pick up at ${COPY[st.step].title}. Resume here, or search Resume setup in the command palette.` }
  }
  const copy = COPY[st.step]
  const card: Card = { ...base, title: copy.title, body: copy.body }
  if (st.step === 'gmail' || st.step === 'calendar') card.connect = 'google'
  if (st.step === 'model') card.provider = providerForModel(ctx)
  if (st.step === 'defaults') {
    card.defaults = { model: modelLabel(sensibleModel(ctx)), autonomy: AUTONOMY_LABEL, notifications: NOTIFY_LABEL }
  }
  if (st.step === 'templates') card.templates = SETUP_TEMPLATES.map(({ id, label, description }) => ({ id, label, description }))
  if (st.step === 'tasks') {
    const agent = ctx.agents.list().find((a) => a.isMain) ?? ctx.agents.list()[0]
    // effective list: folded plugins (web, files, docs) are always on whatever the stored one says
    card.tasks = suggestedTasks({ plugins: agent ? ctx.plugins.idsFor(agent) : [], connected: st.passed })
  }
  return card
}

export const fallbackOf = (c: Card): string => `${c.title}\n${c.body}`

export const isWizardStep = (s: unknown): s is OnboardingStep => typeof s === 'string' && (ONBOARDING_STEPS as readonly string[]).includes(s)
