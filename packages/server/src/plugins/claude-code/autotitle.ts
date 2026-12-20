import type { Ctx } from '../../ctx.js'
import { liveRec, save } from './runner.js'
import { sessions } from './store.js'

const SYSTEM = 'Name a coding task in 2 to 6 plain words, sentence case, like a commit subject: "Fix login redirect", "Add CSV export". Reply with the name only: no quotes, no trailing period, no ellipsis.'
const MAX = 60
const TIMEOUT_MS = 20_000

/** The placeholder a session shows until it is named: the brief's first line, cut at a word, never trailing "…". */
export function placeholderTitle(prompt: string): string {
  const t = prompt.trim().split('\n')[0]!.replace(/\s+/g, ' ').trim()
  if (t.length <= MAX) return t
  const sp = t.slice(0, MAX).lastIndexOf(' ')
  return (sp > MAX / 2 ? t.slice(0, sp) : t.slice(0, MAX)).replace(/[\s.,;:!?-]+$/, '')
}

/** A model's answer as a title: its first line, quotes, markdown and end punctuation gone, at most MAX characters cut at a word. Empty when nothing usable came back. */
export function cleanTitle(raw: string): string {
  const t = raw.trim().split('\n')[0]!.replace(/^(title|name)\s*:\s*/i, '').replace(/[*_`#]/g, '').replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').replace(/(\.\.\.|…|[.!?;:,])+$/, '').replace(/\s+/g, ' ').trim()
  if (!t || t.length <= MAX) return t
  const sp = t.slice(0, MAX).lastIndexOf(' ')
  return sp > MAX / 2 ? t.slice(0, sp) : t.slice(0, MAX)
}

/**
 * Names a new session from its brief on the background (low) model, then replaces the placeholder. Quiet on any failure: the placeholder stays.
 * A title the owner or the Bot set in the meantime (anything but the placeholder) is never overwritten.
 */
export async function nameSession(ctx: Ctx, id: string, prompt: string, placeholder: string, force = false): Promise<string | undefined> {
  const brief = prompt.trim()
  if (!brief) return undefined
  const s0 = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!s0) return undefined
  let out = ''
  try {
    await ctx.claude.stream({ model: ctx.settings.lowModel(ctx.agents.get(s0.agentId)), system: [{ type: 'text', text: SYSTEM }], messages: [{ role: 'user', content: brief.slice(0, 4000) }], tools: [], effort: 'low', thinkingDisplay: 'omitted', contextEditing: false, agentId: s0.agentId, source: 'agent', signal: AbortSignal.timeout(TIMEOUT_MS) }, { start() {}, delta(kind, t) { if (kind === 'text') out += t } })
  } catch { return undefined }
  const title = cleanTitle(out)
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!title || !s || (!force && s.title !== placeholder) || s.discardedAt) return undefined
  s.title = title
  s.titleBy = 'auto'
  s.titleAt = Date.now()
  save(ctx, s, true) // the chat card and the tab follow
  return title
}

/** The owner's Regenerate title: a fresh name from the first brief, replacing whatever the title is now. */
export async function regenerateTitle(ctx: Ctx, id: string): Promise<string | undefined> {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  return s ? nameSession(ctx, id, s.prompt, s.title, true) : undefined
}
