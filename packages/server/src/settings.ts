import { z } from 'zod'
import { ACCENTS, AUTO_REVIEW_LIMITS, THEME_IDS, AUTONOMY_LEVELS, autonomyPatch, DANGER_IDS, DEFAULT_APPROVAL_MODES, DEFAULT_MODEL, DEFAULT_QUICK_CHECKS, QUICK_CHECK_MODELS, REVIEWER_MODEL, BUDGET_FEATURES, CONTEXT_LIMITS, DEFAULT_SETTINGS, MODES, PROFILE_MAX, PROVIDER_IDS, resolveTimezone, SLOT_IDS, SURFACES, TOOL_SEARCH_MODES, PERSISTENCE } from '@boathouse/protocol'
import type { AccentId, Agent, Autonomy, BudgetFeature, DangerId, Mode, ProviderId, ResolvedContext, Settings, Surface, ToolSearchMode, Persistence } from '@boathouse/protocol'
import { kvGet, kvSet, type DB } from './db.js'
import { migrateOpenAi, normModel, providerOf, tierModel } from './providers/models.js'
import { normDomains } from './trusted.js'
import { HttpError } from './util.js'

const lim = (k: keyof typeof CONTEXT_LIMITS) => z.number().int().min(CONTEXT_LIMITS[k][0]).max(CONTEXT_LIMITS[k][1])
/** Every Dev mode › Context field, bounded; also validates a Bot's overrides. */
export const contextFields = z.object({
  ownWakeLines: lim('ownWakeLines'), sharedWakeLines: lim('sharedWakeLines'), filesInlineTokens: lim('filesInlineTokens'),
  clearTrigger: lim('clearTrigger'), clearKeep: lim('clearKeep'), clearAtLeast: lim('clearAtLeast'), heartbeatExchanges: lim('heartbeatExchanges'),
  toolSearch: z.enum(TOOL_SEARCH_MODES as [ToolSearchMode, ...ToolSearchMode[]]), spillChars: lim('spillChars'), compaction: z.boolean(), contextIndex: z.boolean(), retrieveExcerpts: z.boolean(),
})
export const contextOverride = contextFields.partial().strict()
const usdCap = z.number().min(0).max(100_000)
const rules = z.array(z.string().max(AUTO_REVIEW_LIMITS.maxChars)).max(AUTO_REVIEW_LIMITS.maxRules)
const knownZone = (tz: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false } }
const patchSchema = z
  .object({
    model: z.string().min(1).max(200),
    agentBox: z.string().max(200).nullable(),
    reviewerModel: z.string().min(1).max(200),
    effort: z.enum(['low', 'medium', 'high']),
    voiceAckMs: z.number().finite().transform((n) => Math.min(5000, Math.max(0, Math.round(n)))),
    timezone: z.string().max(100).refine((tz) => tz === '' || knownZone(tz), 'Unknown timezone'), // '' = follow the system zone
    theme: z.enum(['system', ...THEME_IDS]),
    fontFamily: z.enum(['system', 'inter', 'serif', 'mono']),
    density: z.enum(['compact', 'default', 'comfortable']),
    accent: z.enum(['default', ...(Object.keys(ACCENTS) as [AccentId, ...AccentId[]])]),
    radius: z.enum(['default', 'sharp', 'round']),
    chatWidth: z.enum(['narrow', 'default', 'wide']),
    messageBubbles: z.enum(['auto', 'on', 'off']),
    docDiffs: z.boolean(),
    dashboardStyle: z.enum(['apple-hig', 'editorial', 'terminal', 'boathouse', 'custom']),
    dashboardStylePrompt: z.string().max(8000),
    trustedDomains: z.array(z.string().max(255)).max(500).transform(normDomains),
    autoReview: z
      .object({ isEnabled: z.boolean(), allowInstructions: rules, blockInstructions: rules })
      .partial(),
    taskLocation: z.enum(['host', 'box']),
    approvalModes: z.record(z.enum(SURFACES as [Surface, ...Surface[]]), z.enum(MODES as [Mode, ...Mode[]])),
    autonomy: z.enum(AUTONOMY_LEVELS as unknown as [Autonomy, ...Autonomy[]]),
    autonomyOverride: z.boolean(),
    disabledPlugins: z.array(z.string().max(200)).max(500),
    pluginCatalog: z.string().max(300),
    allowWebhooks: z.boolean(),
    toolPolicy: z.record(z.string().max(200), z.enum(['allow', 'ask', 'block'])),
    capabilities: z.record(z.enum(SLOT_IDS), z.string().regex(/^[a-z0-9-]{1,40}$/)),
    budget: z
      .object({
        dailyUsdPerBot: usdCap,
        dailyUsdTotal: usdCap,
        perProvider: z.record(z.enum(PROVIDER_IDS as [ProviderId, ...ProviderId[]]), usdCap),
        perFeature: z.record(z.enum(BUDGET_FEATURES as unknown as [BudgetFeature, ...BudgetFeature[]]), usdCap),
        hardStop: z.boolean(),
        ntfy: z.boolean(),
      })
      .partial()
      .strict(),
    activity: z.object({ enabled: z.boolean(), model: z.string().max(200) }).partial().strict(),
    assistant: z.object({ decide: z.boolean(), danger: z.array(z.enum(DANGER_IDS as unknown as [DangerId, ...DangerId[]])).max(DANGER_IDS.length) }).partial().strict(),
    quickChecks: z.object({ enabled: z.boolean(), model: z.string().min(1).max(200) }).partial().strict(),
    planFallback: z.boolean(),
    planOnly: z.boolean(),
    rerank: z.boolean(),
    healthDigest: z.object({ enabled: z.boolean(), threshold: z.number().int().min(1).max(100) }).partial().strict(),
    context: contextFields.omit({ toolSearch: true, spillChars: true, compaction: true }).partial().strict(),
    crew: z.object({ costCapUsd: z.number().min(0.01).max(1000), concierge: z.enum(['off', 'suggest', 'auto']), botHourlyUsd: z.number().min(0.01).max(1000), botGlobalHourlyUsd: z.number().min(0.01).max(1000) }).partial().strict(),
    loop: z
      .object({
        thinkingDisplay: z.enum(['summarized', 'omitted']),
        maxRounds: z.number().int().min(1).max(200),
        toolSearch: z.preprocess((v) => (v === 'on' ? 'native' : v), contextFields.shape.toolSearch), // old clients PUT 'on'
        spillChars: contextFields.shape.spillChars,
        contextEditing: z.boolean(),
        compaction: z.boolean(),
        ctxtree: z.boolean().optional(),
        codeMode: z.boolean(),
        subagentMaxConcurrent: z.number().int().min(1).max(10),
        subagentMaxRounds: z.number().int().min(1).max(100),
        persistence: z.enum(PERSISTENCE as [Persistence, ...Persistence[]]),
        jobStallMin: z.number().int().min(1).max(240),
        profile: z.string().max(20_000), // cap enforced in put() so an oversized pre-migration value can still round-trip
        /** Old name of `profile`, still accepted from old clients. */
        globalInstructions: z.string().max(20_000),
      })
      .partial()
      .strict(),
  })
  .partial()
  .strict()

const quickIds = new Set(QUICK_CHECK_MODELS.map((m) => m.id))
const quickOf = (q?: { enabled?: boolean; model?: string }) => ({
  ...DEFAULT_QUICK_CHECKS,
  ...q,
  model: q?.model && quickIds.has(q.model) ? q.model : DEFAULT_QUICK_CHECKS.model,
})

export class SettingsStore {
  constructor(private db: DB) {
    // 'UTC' was the stuck legacy default (computed once, then persisted by whole-object PUTs), never a choice: reset it once so the system zone is followed.
    if (!kvGet(db, 'settings_tz_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.timezone === 'UTC') kvSet(db, 'settings', JSON.stringify({ ...s, timezone: '' }))
      }
      kvSet(db, 'settings_tz_migrated', '1')
    }
    // Crew cost cap doubled from $0.50 to $1.00: bump any stored value still at the old default.
    if (!kvGet(db, 'settings_crew_cap_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.crew?.costCapUsd === 0.5) kvSet(db, 'settings', JSON.stringify({ ...s, crew: { ...s.crew, costCapUsd: 1 } }))
      }
      kvSet(db, 'settings_crew_cap_migrated', '1')
    }
    // Round limits raised (40 -> 60, 15 -> 30): bump stored values still at the old defaults.
    if (!kvGet(db, 'settings_loop_rounds_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.loop?.maxRounds === 40 || s.loop?.subagentMaxRounds === 15) kvSet(db, 'settings', JSON.stringify({ ...s, loop: { ...s.loop, ...(s.loop.maxRounds === 40 ? { maxRounds: 60 } : {}), ...(s.loop.subagentMaxRounds === 15 ? { subagentMaxRounds: 30 } : {}) } }))
      }
      kvSet(db, 'settings_loop_rounds_migrated', '1')
    }
    // One trusted-domain list: seed it once from the old web_fetch and Chrome allowlists (never read again).
    if (!kvGet(db, 'settings_trusted_migrated')) {
      const raw = kvGet(db, 'settings')
      const s = (raw ? JSON.parse(raw) : {}) as Partial<Settings>
      const old = (t: string): string[] => { try { return (JSON.parse((db.prepare(`SELECT data FROM ${t} WHERE id='sites'`).get() as { data: string } | undefined)?.data ?? '{}') as { sites?: string[] }).sites ?? [] } catch { return [] } }
      const seed = normDomains([...(s.trustedDomains ?? []), ...old('web_sites'), ...old('chromectl')])
      if (!s.trustedDomains && (raw || seed.length)) kvSet(db, 'settings', JSON.stringify({ ...s, trustedDomains: seed }))
      kvSet(db, 'settings_trusted_migrated', '1')
    }
    // The level is the source of truth: make decide/auto-review/modes follow it. Never lowers anyone's autonomy.
    if (!kvGet(db, 'settings_autonomy_source_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.autonomyOverride === undefined) {
          const L = s.autonomy ?? 'high', d = autonomyPatch(L)
          const decide = s.assistant?.decide ?? true, on = s.autoReview?.isEnabled ?? true, modes = { ...DEFAULT_APPROVAL_MODES, ...s.approvalModes }
          const same = decide === d.assistant.decide && on === d.autoReview.isEnabled && SURFACES.every((x) => modes[x] === d.approvalModes[x])
          const untouched = SURFACES.every((x) => modes[x] === DEFAULT_APPROVAL_MODES[x]) && s.assistant?.decide !== false && s.autoReview?.isEnabled !== false
          const patch = same ? { autonomyOverride: false } : (s.autonomy === undefined || s.autonomy === 'high') && untouched ? { autonomy: 'high', autonomyOverride: false } : { autonomy: L, autonomyOverride: true }
          kvSet(db, 'settings', JSON.stringify({ ...s, ...patch }))
        }
      }
      kvSet(db, 'settings_autonomy_source_migrated', '1')
    }
  }

  /** The effective IANA zone: the owner's choice, else the system's. */
  timezone(): string { return resolveTimezone(this.get().timezone) }

  get(): Settings {
    const raw = kvGet(this.db, 'settings')
    // `webPages` was a screenshots-only vs page-map choice; page maps are always on now, so a saved value is dropped.
    const { webPages: _gone, ...s } = (raw ? JSON.parse(raw) : {}) as Partial<Settings> & { webPages?: unknown }
    const { globalInstructions: old, ...l } = (s.loop ?? {}) as Partial<Settings['loop']> & { globalInstructions?: string }
    const d = s.autonomyOverride === true ? undefined : autonomyPatch(s.autonomy ?? DEFAULT_SETTINGS.autonomy) // the level decides unless overridden
    return {
      ...DEFAULT_SETTINGS,
      ...s,
      model: normModel(s.model || DEFAULT_SETTINGS.model), // bare ids are anthropic's
      reviewerModel: normModel(s.reviewerModel || DEFAULT_SETTINGS.reviewerModel),
      autoReview: { ...DEFAULT_SETTINGS.autoReview, ...s.autoReview, ...d?.autoReview },
      approvalModes: { ...DEFAULT_SETTINGS.approvalModes, ...s.approvalModes, ...d?.approvalModes },
      budget: { ...DEFAULT_SETTINGS.budget, ...s.budget },
      // Pre-profile installs stored the text as loop.globalInstructions; it is read as the profile (never rewritten away).
      loop: { ...DEFAULT_SETTINGS.loop, ...l, profile: l.profile ?? old ?? '', toolSearch: ((l.toolSearch as string) === 'on' ? 'native' : l.toolSearch) ?? DEFAULT_SETTINGS.loop.toolSearch }, // 'on' was renamed 'native'
      context: { ...DEFAULT_SETTINGS.context, ...s.context },
      crew: { ...DEFAULT_SETTINGS.crew, ...s.crew },
      activity: { ...DEFAULT_SETTINGS.activity, ...s.activity },
      assistant: { ...DEFAULT_SETTINGS.assistant, ...s.assistant, ...d?.assistant, danger: s.assistant?.danger ?? DEFAULT_SETTINGS.assistant.danger },
      quickChecks: quickOf(s.quickChecks),
      docDiffs: s.docDiffs !== false,
      planFallback: s.planFallback !== false,
      planOnly: s.planOnly === true,
      rerank: s.rerank === true,
      healthDigest: { ...DEFAULT_SETTINGS.healthDigest, ...s.healthDigest },
    }
  }

  /** Boot-time, idempotent: stored OpenAI ids that are no longer offered move to gpt-6.1-sol; old cheap picks (reviewer, activity line) to gpt-6-luna. */
  migrateOpenAiModels(): void {
    const raw = kvGet(this.db, 'settings')
    if (!raw) return
    const s = JSON.parse(raw) as Partial<Settings>
    const next = { ...s }
    if (s.model) next.model = migrateOpenAi(normModel(s.model))
    if (s.reviewerModel) next.reviewerModel = migrateOpenAi(normModel(s.reviewerModel), true)
    if (s.activity?.model) next.activity = { ...s.activity, model: migrateOpenAi(normModel(s.activity.model), true) }
    if (JSON.stringify(next) !== JSON.stringify(s)) kvSet(this.db, 'settings', JSON.stringify(next))
  }

  /** Merge a partial update; throws HttpError(400) when invalid (e.g. >20 rules or >1000 chars). */
  put(patch: unknown): Settings {
    // Clients PUT the whole Settings object back; halted is read-only here (see setHalted), so drop it rather than 400 every save.
    // webPages was removed (page maps are always on); an older client still sending it is accepted and ignored.
    const { halted: _halted, webPages: _webPages, ...rest } = (patch ?? {}) as Record<string, unknown>
    const r = patchSchema.safeParse(patch && typeof patch === 'object' ? rest : patch)
    if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const cur = this.get()
    const { globalInstructions: old, ...loop } = r.data.loop ?? {}
    const np = loop.profile ?? old
    if (np !== undefined && np.length > PROFILE_MAX && np !== cur.loop.profile) throw new HttpError(400, `loop.profile: at most ${PROFILE_MAX} characters`)
    const p = { ...r.data, loop: { ...loop, ...(old !== undefined && loop.profile === undefined ? { profile: old } : {}) } }
    // A level applies its preset only when it changes (clients PUT the whole object back); explicit modes/decide in the same patch win.
    const lvl = p.autonomy && p.autonomy !== cur.autonomy ? autonomyPatch(p.autonomy) : undefined
    const next: Settings = {
      ...cur,
      ...p,
      autoReview: { ...cur.autoReview, ...lvl?.autoReview, ...p.autoReview },
      approvalModes: { ...cur.approvalModes, ...lvl?.approvalModes, ...p.approvalModes },
      budget: { ...cur.budget, ...p.budget },
      loop: { ...cur.loop, ...p.loop },
      context: { ...cur.context, ...p.context },
      crew: { ...cur.crew, ...p.crew },
      activity: { ...cur.activity, ...p.activity },
      assistant: { ...cur.assistant, ...lvl?.assistant, ...p.assistant, danger: p.assistant?.danger ?? cur.assistant.danger },
      quickChecks: quickOf({ ...cur.quickChecks, ...p.quickChecks }),
      docDiffs: p.docDiffs ?? cur.docDiffs,
      planFallback: p.planFallback ?? cur.planFallback,
      planOnly: p.planOnly ?? cur.planOnly,
      rerank: p.rerank ?? cur.rerank,
      healthDigest: { ...cur.healthDigest, ...p.healthDigest },
    }
    // Override off: stored == effective. An explicit decide/auto-review/mode that differs from the level's preset (older client, API) turns the override on instead of being dropped.
    if (!(p.autonomyOverride ?? cur.autonomyOverride)) {
      const d = autonomyPatch(next.autonomy)
      const differs = (p.assistant?.decide ?? d.assistant.decide) !== d.assistant.decide || (p.autoReview?.isEnabled ?? d.autoReview.isEnabled) !== d.autoReview.isEnabled || SURFACES.some((x) => (p.approvalModes?.[x] ?? d.approvalModes[x]) !== d.approvalModes[x])
      if (differs && !lvl) next.autonomyOverride = true // a level change in the same patch wins (whole-object PUT-backs carry the old preset)
      else Object.assign(next, { assistant: { ...next.assistant, ...d.assistant }, autoReview: { ...next.autoReview, ...d.autoReview }, approvalModes: d.approvalModes, autonomyOverride: false })
    }
    kvSet(this.db, 'settings', JSON.stringify(next))
    const out = this.get()
    this.onChange?.(out)
    return out
  }

  /** The Bot's override, else the global model ('' = use default). */
  modelFor(agent: Agent): string {
    return this.turnModels.get(agent.id) ?? (agent.model ? normModel(agent.model) : this.globalModel())
  }

  /** Every write of the blob (put, setHalted) lands here; ctx publishes it as the `settings` SSE event. */
  onChange?: (s: Settings) => void
  /** Set by createCtx: does this provider have a key? Lets an untouched default follow the provider the owner actually connected. */
  keyed?: (p: ProviderId) => boolean
  /** Set by createCtx: a local model id to use for background work when this provider has no key (and, for OpenAI, no ChatGPT plan), else undefined. */
  lowFallback?: (p: ProviderId) => string | undefined
  /** The global model; the untouched default (Anthropic medium) becomes OpenAI medium when only OpenAI has a key. */
  private globalModel(): string {
    const m = this.get().model
    return m === DEFAULT_MODEL && this.keyed && !this.keyed('anthropic') && this.keyed('openai') ? tierModel('openai', 'medium') : m
  }

  /** Background model: the owner's reviewer pick, else the low tier of the Bot's (or global) provider; when that provider is unusable and a local server runs, a local model. A local Bot stays on its own model; the Bot's own model is never changed. */
  lowModel(agent?: Agent): string {
    const r = this.get().reviewerModel
    if (r !== REVIEWER_MODEL) return r
    const m = agent ? this.modelFor(agent) : this.globalModel()
    const p = providerOf(m)
    return p === 'local' ? m : this.lowFallback?.(p) ?? tierModel(p, 'low')
  }

  /** Transient: the model a single spoken turn runs on (same provider as the Bot, so its session continues). null clears it. */
  private turnModels = new Map<string, string>()
  setTurnModel(agentId: string, model: string | null): void { if (model) this.turnModels.set(agentId, model); else this.turnModels.delete(agentId) }
  /** Clears a turn model; true if one was set (the turn is on the fast model and is being handed to the Bot's own). */
  dropTurnModel(agentId: string): boolean { return this.turnModels.delete(agentId) }

  /** What a turn uses: the global settings with the Bot's overrides on top. */
  contextFor(agent?: Agent): ResolvedContext {
    const { context, loop } = this.get()
    return { ...context, toolSearch: loop.toolSearch, spillChars: loop.spillChars, compaction: loop.compaction, ...agent?.context }
  }

  /** H7 kill switch flag; deliberately not settable through put(). */
  setHalted(halted: boolean): void {
    kvSet(this.db, 'settings', JSON.stringify({ ...this.get(), halted }))
    this.onChange?.(this.get())
  }

  /** Per-Bot override, then global setting. */
  modeFor(agent: Agent, surface: Surface): Mode {
    return agent.approvalModes?.[surface] ?? this.get().approvalModes[surface]
  }
}
