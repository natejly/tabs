import { CODE_ENGINES, CODE_ENGINE_LABELS, PERMISSION_STEPS, type CodeEngineId, type CodeEngineView, type CodeStartRes, type PermissionStep } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { resolveKey } from '../../providers/keys.js'
import { HttpError } from '../../util.js'
import { addBot } from './control.js'
import { engineStatusOf, registeredEngine, type EngineStatus } from './engines.js'
import { create, liveRec, save } from './runner.js'
import { modeLevel, type ModeRec } from './startmode.js'
import { config, repoOf, sessions } from './store.js'

export type EngineView = CodeEngineView

const CLAUDE_MODELS = [{ id: 'default', label: 'Default', isDefault: true }, { id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku' }]
const SIGN_IN = 'Sign in to Claude Code, or add an Anthropic key, in Settings → Models.'
/** Claude Code is the built-in path: no registered engine. Ready with an Anthropic key, or with its own login (`cliState`, filled by the claude-plan plugin that reads `claude auth status`). */
let cliState: ((ctx: Ctx) => Promise<boolean>) | undefined
export const setClaudeCliState = (f: typeof cliState): void => void (cliState = f)
async function claudeStatus(ctx: Ctx): Promise<EngineStatus> {
  if (process.env.BOATHOUSE_FAKE_PROVIDER === '1') return { ready: true, models: CLAUDE_MODELS }
  const ok = config(ctx).auth === 'apiKey' ? !!resolveKey(ctx, 'anthropic') : await (cliState?.(ctx) ?? Promise.resolve(false)).catch(() => false)
  return ok ? { ready: true, models: CLAUDE_MODELS } : { ready: false, hint: SIGN_IN, models: [] }
}

export async function engineView(ctx: Ctx, id: CodeEngineId): Promise<EngineView> {
  {
    const e = registeredEngine(id)
    const base = { id, label: CODE_ENGINE_LABELS[id], ...(id === 'cursor' ? { preview: true } : {}), decides: id === 'claude-code' ? false : e ? !e.enforcesAsk : true }
    try {
      if (id !== 'claude-code') {
        if (!e) return { ...base, ready: false, hint: `${CODE_ENGINE_LABELS[id]} is not available.`, models: [] }
        e.admit(ctx) // plugin off, CLI missing or no agent set up: its own sentence
      }
      const s = await (id === 'claude-code' ? claudeStatus(ctx) : engineStatusOf(id)?.(ctx) ?? Promise.resolve<EngineStatus>({ ready: true, models: [] }))
      return { ...base, ready: s.ready, ...(s.hint ? { hint: s.hint } : {}), models: s.ready ? s.models : [] }
    } catch (e) {
      return { ...base, ready: false, hint: e instanceof Error ? e.message : 'Not available', models: [] }
    }
  }
}
export const engineViews = (ctx: Ctx): Promise<EngineView[]> => Promise.all(CODE_ENGINES.map((id) => engineView(ctx, id)))

const Start = z.object({
  repoId: z.string().min(1).max(64), engine: z.enum(CODE_ENGINES), model: z.string().max(120).optional(),
  mode: z.enum(PERMISSION_STEPS.map((p) => p.id) as [PermissionStep, ...PermissionStep[]]).optional(),
  workspace: z.enum(['new', 'current']).default('new'), prompt: z.string().trim().min(1).max(50_000), botId: z.string().min(1).max(100).optional()
})

/**
 * The owner's own start (New tab, Coding session). The owner pressing Enter is the approval, so there is no start card; everything at run time is the same as a
 * Bot start: per-call cards by mode, attended-only engines, one worker per worktree, worktree provenance, secret-dir policy. Owner only: a paired phone is refused.
 * The record is hosted by the main Bot (approval cards land in its chat, usage counts there) but is `origin: 'user'` with parent `owner`; no Bot is a participant unless the owner picked "With" (`bots: []` at create, then addBot).
 */
export function ownerStartRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/engines', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json({ engines: await engineViews(ctx) })
  })
  app.post('/api/claude-code/sessions', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Start.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const b = p.data
    const repo = repoOf(ctx, b.repoId)
    if (!repo) throw new HttpError(400, 'That folder is not an approved repo. Add it first.')
    const eng = await engineView(ctx, b.engine) // only the chosen engine is probed
    if (!eng.ready) throw new HttpError(409, eng.hint ?? `${eng.label} is not ready.`)
    if (b.model && !eng.models.some((m) => m.id === b.model)) throw new HttpError(400, `${eng.label} has no model "${b.model.slice(0, 60)}".`)
    const model = b.model && b.model !== 'default' ? b.model : b.engine === 'acp' ? eng.models[0]?.id : undefined // an Other agent's "model" is the agent itself
    if (b.botId && !ctx.agents.get(b.botId)) throw new HttpError(400, 'That Bot does not exist.')
    const host = ctx.agents.ensureMain()
    const r = await create(ctx, { agentId: host.id, engine: b.engine, source: 'user', origin: 'user', bots: [], repoId: repo.id, worktree: b.workspace === 'current' ? 'none' : 'new', prompt: b.prompt, ...(model ? { model } : {}) })
    if ('needsConfirmation' in r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Close other apps or sessions and try again.`)
    // ponytail: set right after create, before the worker's first tool call can arrive (a model round trip away); a durable create option if that race ever shows.
    const rec = (liveRec(ctx, r.id) ?? sessions(ctx).get(r.id) ?? r) as ModeRec
    if (b.mode && !eng.decides) rec.startMode = b.mode
    save(ctx, rec)
    if (b.botId) addBot(ctx, rec, b.botId, 'owner') // "With: <Bot>": the owner adding a Bot needs no card; the Bot gets the hand-over brief
    return c.json({ id: rec.id, agentId: rec.agentId, title: rec.title } satisfies CodeStartRes)
  })
}
