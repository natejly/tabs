import { execFileSync } from 'node:child_process'
import { z } from 'zod'
import { UI_LANGUAGES, CUSTOM_THEME_LIMIT, customThemeProblem, isCustomThemeId, isThemePair, CUSTOM_ID_RE, ACCENTS, AUTO_REVIEW_LIMITS, THEME_SETTINGS, currentThemeId, REMOVED_THEMES, migrateTheme, themeById, AUTONOMY_LEVELS, autonomyPatch, chatStep, DANGER_IDS, DEFAULT_APPROVAL_MODES, DEFAULT_MODEL, PREVIOUS_DEFAULT_MODEL, LEGACY_DEFAULT_MODEL, REVIEWER_MODEL, CONTEXT_LIMITS, DEFAULT_SETTINGS, DEFAULT_USAGE_CONFIG, MODES, PROFILE_MAX, PROVIDER_IDS, resolveTimezone, SLOT_IDS, SURFACES, TOOL_SEARCH_MODES, PERSISTENCE, SEARCH_ENGINES, MEMORY_SAVER_MINUTES, validSearchTemplate, VOICE_DEVICES, VOICE_IDLE_UNLOADS, VOICE_LANGUAGES, TALK_LISTENS, TALK_WPM_MIN, TALK_WPM_MAX, TALK_SILENCE_MIN, TALK_SILENCE_MAX } from '@boathouse/protocol'
import type { SettingsSchema } from '@boathouse/protocol'
import type { AnyProviderId, AccentId, Agent, Autonomy, DangerId, Mode, ResolvedContext, Settings, Surface, ToolSearchMode, Persistence, SearchEngineId } from '@boathouse/protocol'
import { seal } from './secrets.js'
import { kvGet, kvSet, type DB } from './db.js'
import { isBuiltin, isCliChat, migrateOpenAi, normModel, providerOf, setUsagePrices, tierModel } from './providers/models.js'
import { customProvider as configuredCustomProvider, setModelConfig } from './providers/registry.js'
import { SETTINGS_SAFETY } from './plugins/scope.js'
import { normDomains } from './trusted.js'
import { HttpError } from './util.js'
import { managedConflict, readManaged, type ManagedPrefs } from './managed.js'

/** macOS: is the OS appearance dark right now? (`defaults` prints "Dark" only in dark mode.) Elsewhere: dark, the default. */
const osIsDark = (): boolean => {
  if (process.platform !== 'darwin') return true
  try { return /dark/i.test(execFileSync('defaults', ['read', '-g', 'AppleInterfaceStyle'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) } catch { return false } // key missing = light
}
const lim = (k: keyof typeof CONTEXT_LIMITS) => z.number().int().min(CONTEXT_LIMITS[k][0]).max(CONTEXT_LIMITS[k][1])
const autonomyOf = (value: unknown): Autonomy => (AUTONOMY_LEVELS as readonly unknown[]).includes(value) ? value as Autonomy : 'high'
const knownModelProvider = (model: string): boolean => {
  const provider = providerOf(model)
  return isBuiltin(provider) || isCliChat(provider) || !!configuredCustomProvider(provider)
}
/** Every Dev mode › Context field, bounded; also validates a Bot's overrides. */
export const contextFields = z.object({
  ownWakeLines: lim('ownWakeLines'), sharedWakeLines: lim('sharedWakeLines'), filesInlineTokens: lim('filesInlineTokens'),
  clearTrigger: lim('clearTrigger'), clearKeep: lim('clearKeep'), clearAtLeast: lim('clearAtLeast'), heartbeatExchanges: lim('heartbeatExchanges'),
  toolSearch: z.enum(TOOL_SEARCH_MODES as [ToolSearchMode, ...ToolSearchMode[]]), spillChars: lim('spillChars'), compaction: z.boolean(), contextIndex: z.boolean(), retrieveExcerpts: z.boolean(),
})
export const contextOverride = contextFields.partial().strict()
/** Spending limits were removed. Older apps PUT the whole object back and a managed profile may still name them, so these members are dropped, never refused. */
const GONE: Record<string, readonly string[]> = { budget: ['dailyUsdPerBot', 'dailyUsdTotal', 'perProvider', 'perFeature', 'hardStop'], crew: ['costCapUsd', 'botHourlyUsd', 'botGlobalHourlyUsd'] }
const dropGone = (k: string) => (v: unknown): unknown => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([m]) => !GONE[k]!.includes(m))) : v)
const rules = z.array(z.string().max(AUTO_REVIEW_LIMITS.maxChars)).max(AUTO_REVIEW_LIMITS.maxRules)
/** http(s) only: the server calls this URL for the owner (documented, owner-only routes), never a file:/ftp:/data: URL. */
const httpUrl = z.string().trim().max(500).refine((u) => { try { return /^https?:$/.test(new URL(u).protocol) } catch { return false } }, 'must be an http or https URL')
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)
const customTheme = z.object({
  id: z.string().refine(isCustomThemeId, 'Bad theme id'),
  label: z.string().trim().min(1).max(48),
  base: z.enum(['light', 'dark']),
  t: z.record(z.string(), hexColor),
  from: z.string().max(48).optional(),
  css: z.string().max(100_000).optional(),
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('openvsx'), ext: z.string().max(170), version: z.string().max(40), url: httpUrl, variant: z.string().max(80) }).strict(),
    z.object({ kind: z.literal('env'), id: z.string().max(48), at: z.number().finite(), image: z.boolean().optional() }).strict(),
  ]).optional(),
}).strict()
const customProvider = z.object({
  id: z.string().regex(CUSTOM_ID_RE, 'lowercase letters, digits and dashes, 2-31 characters').refine((i) => !(PROVIDER_IDS as string[]).includes(i) && !isCliChat(i) && i !== 'custom', 'collides with a built-in provider'),
  name: z.string().trim().min(1).max(60),
  baseUrl: httpUrl,
  keyRef: z.string().max(80),
  models: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
}).strict().refine((p) => p.keyRef === `custom:${p.id}`, { message: 'keyRef must be custom:<id>', path: ['keyRef'] }) // never another provider's sealed key
const modelOverride = z.object({
  contextWindow: z.number().int().min(1000).max(100_000_000), vision: z.boolean(), reasoning: z.boolean(),
  tools: z.boolean(), documents: z.boolean(), parallelTools: z.boolean(), imageResults: z.boolean(), structuredOutput: z.boolean(),
  priceIn: z.number().min(0).max(100_000), priceOut: z.number().min(0).max(100_000),
}).partial().strict()
const usdPerM = z.number().min(0).max(100_000)
const modelId = z.string().min(1).max(250)
/** Usage page: prices, aliases, filter and retention. Whole-map writes; an alias may not point at itself or at another alias (no chains). */
const usageConfig = z.object({
  priceOverrides: z.record(modelId, z.object({ in: usdPerM, out: usdPerM, cacheRead: usdPerM.optional(), cacheWrite: usdPerM.optional() }).strict()),
  aliases: z.record(modelId, modelId).superRefine((a, ctx) => { for (const [k, v] of Object.entries(a)) if (k === v || v in a) ctx.addIssue({ code: 'custom', message: `alias ${k} must point at a model that is not itself an alias` }) }),
  filter: z.object({ mode: z.enum(['off', 'include', 'exclude']), models: z.array(modelId).max(500) }).strict(),
  retentionDays: z.number().int().min(0).max(3650),
}).partial().strict()
/** A font-family list the stylesheet can take as-is: names, commas, quotes; no braces, semicolons or url(). */
const cssFamily = (f: string) => /^[\w .,'"-]*$/.test(f)
const knownZone = (tz: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false } }
/** A theme id from any client or era, under today's name (renamed themes). */
const themeId = z.string().transform(currentThemeId)
const patchSchema = z
  .object({
    model: z.string().min(1).max(200),
    agentBox: z.string().max(200).nullable(),
    runOn: z.enum(['auto', 'cloud', 'local']),
    loadBalancing: z.boolean(),
    loadWeights: z.record(z.string().min(1).max(200), z.enum(['prefer', 'normal', 'less', 'manual'])).refine((r) => Object.keys(r).length <= 200, 'Too many computers'),
    instanceName: z.string().trim().max(60), // '' = the computer's host name
    reviewerModel: z.string().min(1).max(200),
    fallbackModel: z.string().max(200),
    customProviders: z.array(customProvider).max(30).superRefine((l, ctx) => { if (new Set(l.map((p) => p.id)).size !== l.length) ctx.addIssue({ code: 'custom', message: 'duplicate provider id' }) }),
    modelOverrides: z.record(z.string().min(1).max(250), modelOverride),
    effort: z.enum(['low', 'medium', 'high']),
    timezone: z.string().max(100).refine((tz) => tz === '' || knownZone(tz), 'Unknown timezone'), // '' = follow the system zone
    theme: themeId.refine((id) => THEME_SETTINGS.includes(id) || isCustomThemeId(id), 'Unknown theme'),
    // A custom id passes here; resolveTheme falls back when the theme is gone or the wrong base.
    themeLight: themeId.refine((id) => isCustomThemeId(id) || (themeById(id).id === id && themeById(id).base === 'light'), 'Not a light theme'),
    themeDark: themeId.refine((id) => isCustomThemeId(id) || (themeById(id).id === id && themeById(id).base === 'dark'), 'Not a dark theme'),
    customThemes: z.array(customTheme).max(CUSTOM_THEME_LIMIT).superRefine((l, ctx) => { const why = customThemeProblem(l); if (why) ctx.addIssue({ code: 'custom', message: why }) }),
    fontFamily: z.enum(['system', 'inter', 'serif', 'mono']),
    density: z.enum(['compact', 'default', 'comfortable']),
    accent: z.enum(['default', 'system', 'ink', ...(Object.keys(ACCENTS) as [AccentId, ...AccentId[]])]),
    radius: z.enum(['default', 'sharp', 'round']),
    chatWidth: z.enum(['narrow', 'default', 'wide', 'full']),
    htmlPreviewWidth: z.enum(['chat', 'wide', 'full']),
    language: z.enum(UI_LANGUAGES),
    timestampFormat: z.enum(['system', '12h', '24h']),
    usageShows: z.enum(['used', 'remaining']),
    screenReaderAnnouncements: z.enum(['status', 'messages', 'everything']),
    screenReaderWindowTitle: z.boolean(),
    separateFonts: z.boolean(),
    promptFontSize: z.number().int().min(12).max(20),
    codeFontSize: z.number().int().min(10).max(18),
    promptFontFamily: z.string().trim().max(200).refine(cssFamily, 'Use a font name'),
    codeFontFamily: z.string().trim().max(200).refine(cssFamily, 'Use a font name'),
    terminalFontFamily: z.string().trim().max(200).refine(cssFamily, 'Use a font name'),
    fontSmoothing: z.boolean(),
    codeWordWrap: z.boolean(),
    confirmDelete: z.boolean(),
    confirmUnpin: z.boolean(),
    confirmArchive: z.boolean(),
    envBadge: z.enum(['pill', 'artwork', 'none']),
    sharedPanelWidth: z.boolean(),
    keepComposerContext: z.boolean(),
    stageSide: z.enum(['right', 'left']),
    liquidGlass: z.boolean(),
    glassOpacity: z.number().int().min(40).max(100),
    contrast: z.number().int().min(50).max(200),
    panelAnimation: z.number().int().min(0).max(400),
    voiceStreaming: z.boolean(),
    voiceLive: z.boolean(),
    voiceDevice: z.enum(VOICE_DEVICES),
    voiceIdleUnload: z.enum(VOICE_IDLE_UNLOADS),
    voiceLanguage: z.string().refine((l) => VOICE_LANGUAGES.some(([id]) => id === l), 'Unknown language'),
    talkListen: z.enum(TALK_LISTENS),
    talkVoice: z.string().max(80).regex(/^[\w .()'-]*$/, 'Unknown voice'),
    talkWpm: z.number().int().min(TALK_WPM_MIN).max(TALK_WPM_MAX),
    talkSilenceMs: z.number().int().min(TALK_SILENCE_MIN).max(TALK_SILENCE_MAX),
    talkWake: z.boolean(),
    keepAwake: z.boolean(),
    updateChannel: z.enum(['stable', 'nightly']),
    providerUpdateChecks: z.boolean(),
    autoUpdateProviders: z.boolean(),
    warnBeforeQuit: z.boolean(),
    quitMode: z.enum(['hold', 'double']),
    powerCheckSeconds: z.union([z.literal(15), z.literal(30), z.literal(60), z.literal(120), z.literal(300)]),
    powerProfile: z.enum(['balanced', 'performance', 'battery']),
    pauseWhenLocked: z.boolean(),
    pauseWhenLowPower: z.boolean(),
    providerCheckMinutes: z.union([z.literal(1), z.literal(2), z.literal(5), z.literal(10), z.literal(30)]),
    searchEngine: z.enum(SEARCH_ENGINES.map((e) => e.id) as [SearchEngineId, ...SearchEngineId[]]),
    searchTemplate: z.string().max(500).refine((t) => t === '' || validSearchTemplate(t), 'A search address starts with http:// or https:// and contains %s'),
    searchSuggestions: z.boolean(),
    showFullUrls: z.boolean(),
    showHomeButton: z.boolean(),
    homepage: z.string().max(2048).refine((t) => t === '' || /^https?:\/\/[^\s/]+/i.test(t), 'A home page starts with http:// or https://'),
    autoFloatPreview: z.boolean(),
    agentPages: z.enum(['beside', 'floating', 'off']),
    showBookmarksBar: z.boolean(),
    memorySaver: z.boolean(),
    memorySaverMinutes: z.number().refine((m) => (MEMORY_SAVER_MINUTES as readonly number[]).includes(m), 'Pick one of the listed times'),
    browserZoom: z.number().int().min(25).max(500),
    browserRecordingFps: z.union([z.literal(30), z.literal(60)]),
    browserRecordingOverlays: z.boolean(),
    browserDevice: z.string().min(1).max(60),
    browserAppearance: z.enum(['system', 'light', 'dark']),
    browserArtifactsAfterDays: z.number().int().min(1).max(365),
    messageBubbles: z.enum(['auto', 'on', 'off']),
    showBotToolCalls: z.boolean(),
    showCodeToolCalls: z.boolean(),
    codeTheme: themeId.refine((id) => id === '' || isThemePair(id) || isCustomThemeId(id) || themeById(id).id === id, 'Unknown theme'), // a custom id passes; the tab follows the app when that theme is gone
    toolCallFilter: z.enum(['all', 'failures', 'zen']),
    botToolFailuresOnly: z.boolean(),
    codeToolFailuresOnly: z.boolean(),
    sendShortcut: z.enum(['enter', 'modMultiline', 'mod']),
    followUpDefault: z.enum(['steer', 'queue']),
    subagentClick: z.enum(['tab', 'main']),
    resizeImages: z.boolean(),
    slashSkills: z.boolean(),
    disabledSkills: z.array(z.string().regex(/^[A-Za-z0-9][\w:.-]{0,63}$/)).max(200).transform((a) => [...new Set(a)]),
    openAtLastMessage: z.boolean(),
    responseStreaming: z.enum(['full', 'paragraph']),
    largePasteAttach: z.boolean(),
    composerControls: z.enum(['simple', 'full']),
    richComposer: z.boolean(),
    secretPasteGuard: z.boolean(),
    recentSwitcher: z.boolean(),
    openLinksIn: z.enum(['tab', 'system']),
    showBotNames: z.boolean(),
    docDiffs: z.boolean(),
    dashboardStyle: z.enum(['apple-hig', 'editorial', 'terminal', 'boathouse', 'custom']),
    dashboardStylePrompt: z.string().max(8000),
    trustedDomains: z.array(z.string().max(255)).max(500).transform(normDomains),
    codeModelFavorites: z.array(z.string().trim().min(1).max(200)).max(200),
    codeModelHidden: z.array(z.string().trim().min(1).max(200)).max(200),
    codeCustomModels: z.array(z.string().trim().min(1).max(200)).max(100),
    codeLimitRecovery: z.enum(['resume', 'snooze', 'off']),
    codeDeleteOldTools: z.boolean(),
    codeHandoffTokens: z.number().int().min(1024).max(64_000),
    codeFallbackModel: z.string().trim().max(200),
    codeAutoCompact: z.number().int().refine((n) => n === 0 || (n >= 100_000 && n <= 1_000_000), 'Use 0 or 100000 to 1000000'),
    codeIdleCompaction: z.enum(['never', 'on-return', 'before-expiry']),
    codeSuggestPrompt: z.boolean(),
    codeEffortDisplay: z.enum(['label', 'bars']),
    terminalFontSize: z.number().int().min(8).max(20),
    terminalConfirmClose: z.boolean(),
    terminalScreenReader: z.boolean(),
    autoReview: z
      .object({ isEnabled: z.boolean(), allowInstructions: rules, blockInstructions: rules })
      .partial(),
    approvalModes: z.record(z.enum(SURFACES as [Surface, ...Surface[]]), z.enum(MODES as [Mode, ...Mode[]])),
    autonomy: z.enum(AUTONOMY_LEVELS as unknown as [Autonomy, ...Autonomy[]]),
    autonomyOverride: z.boolean(),
    disabledPlugins: z.array(z.string().max(200)).max(500),
    pluginCatalog: z.string().max(300),
    allowUnsignedPlugins: z.boolean(),
    workflowsEnabled: z.boolean(),
    keybindings: z.array(z.object({ command: z.string().regex(/^-?[a-z][A-Za-z0-9:._-]{0,60}$/), key: z.string().regex(/^[A-Za-z0-9+\[\]\\,.\/;'`=-]{1,40}$/), when: z.string().max(100).regex(/^[a-zA-Z!&|() ]*$/).optional() })).max(200),
    allowWebhooks: z.boolean(),
    holdWebhooks: z.boolean(),
    routineGateScripts: z.boolean(),
    agentSchedules: z.boolean(),
    toolPolicy: z.record(z.string().max(200), z.enum(['allow', 'ask', 'block'])),
    capabilities: z.record(z.enum(SLOT_IDS), z.string().regex(/^[a-z0-9-]{1,40}$/)),
    budget: z.preprocess(dropGone('budget'), z.object({ ntfy: z.boolean() }).partial().strict()), // the phone alerts switch
    // Old clients PUT the whole object back: the removed activity.model and quickChecks are accepted and ignored.
    activity: z.object({ enabled: z.boolean() }).partial(),
    assistant: z.object({ decide: z.boolean(), danger: z.array(z.enum(DANGER_IDS as unknown as [DangerId, ...DangerId[]])).max(DANGER_IDS.length) }).partial().strict(),
    quickChecks: z.unknown(),
    planFallback: z.boolean(),
    planOnly: z.boolean(),
    rerank: z.boolean(), // flat alias kept on purpose (rollback builds + /api/settings shape; Nate 2026-11-03)
    plugins: z.record(z.string().max(100), z.record(z.string().max(100), z.unknown())), // shape only; put() validates against the registered schemas
    usageConfig,
    healthDigest: z.object({ enabled: z.boolean(), threshold: z.number().int().min(1).max(100) }).partial().strict(),
    telemetry: z.object(Object.fromEntries(['tracesUrl', 'metricsUrl', 'logsUrl'].map((k) => [k, z.union([z.literal(''), z.string().max(500).url().regex(/^https?:\/\//)])]))).partial().strict(),
    usageSources: z.object({ enabled: z.boolean(), resetCredits: z.boolean() }).partial().strict(),
    context: contextFields.omit({ toolSearch: true, spillChars: true, compaction: true }).partial().strict(),
    crew: z.preprocess(dropGone('crew'), z.object({ concierge: z.enum(['off', 'suggest', 'auto']) }).partial().strict()),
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

/** Version of the flat -> settings.plugins[id] copy; bump when a release declares more `legacy` fields. */
const PLUGINS_V = 2 // 2: retrieval.rerank
type Field = SettingsSchema['fields'][number]
const unsafeName = (k: string) => SETTINGS_SAFETY.includes(k) || /skip|approv/i.test(k)
/** Why `v` is not a valid value for `f`, else undefined. */
const badValue = (f: Field, v: unknown): string | undefined =>
  f.kind === 'toggle' ? (typeof v === 'boolean' ? undefined : 'must be true or false')
  : f.kind === 'select' ? (f.options.some((o) => o.value === v) ? undefined : `must be one of ${f.options.map((o) => o.value).join(', ')}`)
  : f.kind === 'number' ? (typeof v === 'number' && Number.isFinite(v) && v >= f.min && v <= f.max ? undefined : `must be a number from ${f.min} to ${f.max}`)
  : typeof v === 'string' && v.length <= 8000 ? undefined : 'must be text of at most 8000 characters'

export class SettingsStore {
  /** Plugin-declared settings (registerPluginSchemas); empty until boot wires them. */
  private schemas = new Map<string, SettingsSchema>()
  /** Settings an organization's MDM profile fixes (macOS managed preferences). They override stored values and put() refuses to change them. */
  readonly managed: ManagedPrefs
  /** `sealRoot`: the data root whose secrets.key seals `secret` fields on write. */
  constructor(private db: DB, osDark: () => boolean = osIsDark, private sealRoot?: string) {
    // Only real settings with valid values count; halted, plugins and anything unknown are ignored.
    this.managed = readManaged((k, v) => k in DEFAULT_SETTINGS && k !== 'halted' && k !== 'plugins' && patchSchema.safeParse({ [k]: v }).success)
    for (const k of Object.keys(GONE)) if (this.managed.values[k]) { // a managed value replaces the whole key, so one that only held limits must not blank or lock the rest
      this.managed.values[k] = dropGone(k)(this.managed.values[k])
      if (!Object.keys(this.managed.values[k] as object).length) delete this.managed.values[k]
    }
    // Only Light and Dark remain: any stored theme becomes one of them once ('system' = the OS appearance now, then fixed).
    if (!kvGet(db, 'settings_theme_two_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as { theme?: string }
        if (s.theme !== undefined) kvSet(db, 'settings', JSON.stringify({ ...s, theme: migrateTheme(s.theme, s.theme === 'system' && osDark()) }))
      }
      kvSet(db, 'settings_theme_two_migrated', '1')
    }
    // 'UTC' was the stuck legacy default (computed once, then persisted by whole-object PUTs), never a choice: reset it once so the system zone is followed.
    if (!kvGet(db, 'settings_tz_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.timezone === 'UTC') kvSet(db, 'settings', JSON.stringify({ ...s, timezone: '' }))
      }
      kvSet(db, 'settings_tz_migrated', '1')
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
    // Bot replies are plain prose now (default 'off'): flip owners still on the old default ('auto'); 'on' and 'off' are explicit choices and stay.
    if (!kvGet(db, 'settings_bubbles_prose_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.messageBubbles === 'auto') kvSet(db, 'settings', JSON.stringify({ ...s, messageBubbles: 'off' }))
      }
      kvSet(db, 'settings_bubbles_prose_migrated', '1')
    }
    // Bot replies are text bubbles again (default 'on'). #737 flipped 'auto' to 'off' and left no record of who chose 'off', so restore every stored 'off' once (the only owner asked); picking 'off' afterwards sticks.
    if (!kvGet(db, 'settings_bubbles_restored_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.messageBubbles === 'off') kvSet(db, 'settings', JSON.stringify({ ...s, messageBubbles: 'on' }))
      }
      kvSet(db, 'settings_bubbles_restored_migrated', '1')
    }
    // Tool calls in Bot chats are hidden by default now. Clients PUT the whole object back, so a stored `true` is the old default as often as a choice: hide them once; turning them on afterwards sticks.
    if (!kvGet(db, 'settings_bot_tool_calls_hidden_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.showBotToolCalls !== false) kvSet(db, 'settings', JSON.stringify({ ...s, showBotToolCalls: false }))
      }
      kvSet(db, 'settings_bot_tool_calls_hidden_migrated', '1')
    }
    // The level is the source of truth: make decide/auto-review/modes follow it. Never lowers anyone's autonomy.
    const rawAutonomy = kvGet(db, 'settings')
    if (rawAutonomy) {
      const s = JSON.parse(rawAutonomy) as Partial<Settings>
      if (s.autonomy !== undefined && s.autonomy !== autonomyOf(s.autonomy)) kvSet(db, 'settings', JSON.stringify({ ...s, autonomy: 'high', autonomyOverride: false }))
    }
    if (!kvGet(db, 'settings_autonomy_source_migrated')) {
      const raw = kvGet(db, 'settings')
      if (raw) {
        const s = JSON.parse(raw) as Partial<Settings>
        if (s.autonomyOverride === undefined) {
          const L = autonomyOf(s.autonomy), d = autonomyPatch(L)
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

  /** Boot: remember each plugin's settings schema and copy legacy flat values into settings.plugins[id] (versioned, idempotent, never deletes the flat key so a rollback build still reads it). Throws on a safety key. */
  registerPluginSchemas(list: { id: string; settings?: SettingsSchema }[]): void {
    for (const { id, settings } of list) {
      if (!settings) continue
      for (const f of settings.fields) for (const k of [f.key, f.legacy]) if (k && unsafeName(k)) throw new Error(`plugin ${id}: settings field "${k}" is a safety key (owner-only)`)
      this.schemas.set(id, settings)
    }
    if (Number(kvGet(this.db, 'settings_plugins_v') ?? 0) >= PLUGINS_V) return
    const raw = kvGet(this.db, 'settings')
    if (raw) {
      const s = JSON.parse(raw) as Record<string, unknown> & { plugins?: Record<string, Record<string, unknown>> }
      let changed = false
      const plugins = { ...s.plugins }
      for (const [id, sch] of this.schemas) for (const f of sch.fields) {
        if (f.legacy && s[f.legacy] !== undefined && plugins[id]?.[f.key] === undefined) { plugins[id] = { ...plugins[id], [f.key]: s[f.legacy] }; changed = true }
      }
      if (changed) kvSet(this.db, 'settings', JSON.stringify({ ...s, plugins }))
    }
    kvSet(this.db, 'settings_plugins_v', String(PLUGINS_V))
  }

  /** A plugin's setting: the stored flat legacy key (an older build may have written it), else plugins[id][key], else the schema default. */
  pluginSetting(id: string, key: string): unknown {
    const f = this.schemas.get(id)?.fields.find((x) => x.key === key)
    const raw = kvGet(this.db, 'settings')
    const s = (raw ? JSON.parse(raw) : {}) as Record<string, unknown> & { plugins?: Record<string, Record<string, unknown>> }
    return (f?.legacy ? s[f.legacy] : undefined) ?? s.plugins?.[id]?.[key] ?? f?.default
  }

  /** The effective IANA zone: the owner's choice, else the system's. */
  timezone(): string { return resolveTimezone(this.get().timezone) }

  get(): Settings {
    const raw = kvGet(this.db, 'settings')
    // `webPages` was a screenshots-only vs page-map choice; page maps are always on now, so a saved value is dropped.
    // taskLocation (host/box) had no writer and box was the only reachable value; likewise dropped.
    const { webPages: _gone, taskLocation: _tl, quickChecks: _qc, ...s } = (raw ? JSON.parse(raw) : {}) as Partial<Settings> & { webPages?: unknown; taskLocation?: unknown; quickChecks?: unknown } // quickChecks was folded into the Background model
    const { globalInstructions: old, ...l } = (s.loop ?? {}) as Partial<Settings['loop']> & { globalInstructions?: string }
    const d = s.autonomyOverride === true ? undefined : autonomyPatch(s.autonomy ?? DEFAULT_SETTINGS.autonomy) // the level decides unless overridden
    const out: Settings = {
      ...DEFAULT_SETTINGS,
      ...s,
      model: normModel(s.model || DEFAULT_SETTINGS.model), // bare ids are anthropic's
      reviewerModel: !s.reviewerModel || s.reviewerModel === REVIEWER_MODEL ? REVIEWER_MODEL : normModel(s.reviewerModel),
      autoReview: { ...DEFAULT_SETTINGS.autoReview, ...s.autoReview, ...d?.autoReview },
      approvalModes: { ...DEFAULT_SETTINGS.approvalModes, ...s.approvalModes, ...d?.approvalModes },
      budget: { ntfy: s.budget?.ntfy ?? DEFAULT_SETTINGS.budget.ntfy }, // named members only: a stored spending limit is left behind
      // Pre-profile installs stored the text as loop.globalInstructions; it is read as the profile (never rewritten away).
      loop: { ...DEFAULT_SETTINGS.loop, ...l, profile: l.profile ?? old ?? '', toolSearch: ((l.toolSearch as string) === 'on' ? 'native' : l.toolSearch) ?? DEFAULT_SETTINGS.loop.toolSearch }, // 'on' was renamed 'native'
      context: { ...DEFAULT_SETTINGS.context, ...s.context },
      crew: { concierge: s.crew?.concierge ?? DEFAULT_SETTINGS.crew.concierge },
      activity: { enabled: s.activity?.enabled ?? DEFAULT_SETTINGS.activity.enabled }, // the old activity.model was folded into the Background model
      assistant: { ...DEFAULT_SETTINGS.assistant, ...s.assistant, ...d?.assistant, danger: s.assistant?.danger ?? DEFAULT_SETTINGS.assistant.danger },
      stageSide: s.stageSide === 'left' ? 'left' : 'right',
      liquidGlass: s.liquidGlass !== false,
      glassOpacity: Math.min(100, Math.max(40, Math.round(Number(s.glassOpacity) || DEFAULT_SETTINGS.glassOpacity))),
      contrast: Math.min(200, Math.max(50, Math.round(Number(s.contrast) || DEFAULT_SETTINGS.contrast))),
      confirmUnpin: s.confirmUnpin === true,
      confirmArchive: s.confirmArchive === true,
      quitMode: s.quitMode === 'double' ? 'double' : 'hold',
      powerCheckSeconds: ([15, 30, 60, 120, 300] as const).find((m) => m === s.powerCheckSeconds) ?? 60,
      panelAnimation: Number.isFinite(Number(s.panelAnimation)) && s.panelAnimation !== undefined ? Math.min(400, Math.max(0, Math.round(Number(s.panelAnimation)))) : DEFAULT_SETTINGS.panelAnimation,
      voiceStreaming: s.voiceStreaming !== false,
      voiceLive: s.voiceLive === true,
      voiceDevice: VOICE_DEVICES.find((v) => v === s.voiceDevice) ?? DEFAULT_SETTINGS.voiceDevice,
      voiceIdleUnload: VOICE_IDLE_UNLOADS.find((v) => v === s.voiceIdleUnload) ?? DEFAULT_SETTINGS.voiceIdleUnload,
      voiceLanguage: VOICE_LANGUAGES.find(([id]) => id === s.voiceLanguage)?.[0] ?? DEFAULT_SETTINGS.voiceLanguage,
      talkListen: TALK_LISTENS.find((v) => v === s.talkListen) ?? DEFAULT_SETTINGS.talkListen,
      talkVoice: typeof s.talkVoice === 'string' && /^[\w .()'-]{0,80}$/.test(s.talkVoice) ? s.talkVoice : DEFAULT_SETTINGS.talkVoice,
      talkWpm: typeof s.talkWpm === 'number' && Number.isInteger(s.talkWpm) && s.talkWpm >= TALK_WPM_MIN && s.talkWpm <= TALK_WPM_MAX ? s.talkWpm : DEFAULT_SETTINGS.talkWpm,
      talkSilenceMs: typeof s.talkSilenceMs === 'number' && Number.isInteger(s.talkSilenceMs) && s.talkSilenceMs >= TALK_SILENCE_MIN && s.talkSilenceMs <= TALK_SILENCE_MAX ? s.talkSilenceMs : DEFAULT_SETTINGS.talkSilenceMs,
      talkWake: s.talkWake === true,
      keepAwake: s.keepAwake !== false,
      updateChannel: s.updateChannel === 'nightly' ? 'nightly' : 'stable',
      providerUpdateChecks: s.providerUpdateChecks !== false,
      autoUpdateProviders: s.autoUpdateProviders === true,
      warnBeforeQuit: s.warnBeforeQuit === true,
      powerProfile: s.powerProfile === 'battery' || s.powerProfile === 'performance' ? s.powerProfile : 'balanced',
      pauseWhenLocked: s.pauseWhenLocked !== false,
      pauseWhenLowPower: s.pauseWhenLowPower !== false,
      providerCheckMinutes: ([1, 2, 5, 10, 30] as const).find((m) => m === s.providerCheckMinutes) ?? 5,
      browserZoom: Math.min(500, Math.max(25, Math.round(Number(s.browserZoom) || DEFAULT_SETTINGS.browserZoom))),
      browserDevice: typeof s.browserDevice === 'string' && s.browserDevice.trim() ? s.browserDevice.trim().slice(0, 60) : DEFAULT_SETTINGS.browserDevice,
      browserAppearance: s.browserAppearance === 'light' || s.browserAppearance === 'dark' ? s.browserAppearance : 'system',
      browserArtifactsAfterDays: Math.min(365, Math.max(1, Math.round(Number(s.browserArtifactsAfterDays) || DEFAULT_SETTINGS.browserArtifactsAfterDays))),
      searchTemplate: typeof s.searchTemplate === 'string' && validSearchTemplate(s.searchTemplate) ? s.searchTemplate : '',
      searchSuggestions: s.searchSuggestions === true,
      showFullUrls: s.showFullUrls === true,
      showHomeButton: s.showHomeButton === true,
      homepage: typeof s.homepage === 'string' && /^https?:\/\/[^\s/]+/i.test(s.homepage) ? s.homepage.slice(0, 2048) : '',
      autoFloatPreview: s.autoFloatPreview === true,
      agentPages: s.agentPages === 'floating' || s.agentPages === 'off' ? s.agentPages : 'beside',
      showBookmarksBar: s.showBookmarksBar === true,
      memorySaver: s.memorySaver !== false,
      memorySaverMinutes: (MEMORY_SAVER_MINUTES as readonly number[]).includes(Number(s.memorySaverMinutes)) ? Number(s.memorySaverMinutes) : DEFAULT_SETTINGS.memorySaverMinutes,
      browserRecordingFps: s.browserRecordingFps === 60 ? 60 : 30,
      browserRecordingOverlays: s.browserRecordingOverlays === true,
      openLinksIn: s.openLinksIn === 'system' ? 'system' : 'tab',
      searchEngine: SEARCH_ENGINES.some((e) => e.id === s.searchEngine) ? s.searchEngine! : DEFAULT_SETTINGS.searchEngine,
      showBotToolCalls: (s.showBotToolCalls ?? s.showToolCalls) === true, // off unless turned on; one `showToolCalls` switch used to cover both surfaces
      showCodeToolCalls: (s.showCodeToolCalls ?? s.showToolCalls) !== false,
      codeTheme: typeof s.codeTheme === 'string' && (s.codeTheme === '' || isThemePair(s.codeTheme) || isCustomThemeId(s.codeTheme) || themeById(s.codeTheme).id === currentThemeId(s.codeTheme)) ? s.codeTheme : DEFAULT_SETTINGS.codeTheme,
      showBotNames: s.showBotNames === true,
      docDiffs: s.docDiffs !== false,
      planFallback: s.planFallback !== false,
      planOnly: s.planOnly === true,
      rerank: s.rerank === true,
      healthDigest: { ...DEFAULT_SETTINGS.healthDigest, ...s.healthDigest },
      telemetry: { ...DEFAULT_SETTINGS.telemetry, ...s.telemetry },
      usageSources: { ...DEFAULT_SETTINGS.usageSources, ...s.usageSources },
      usageConfig: { ...DEFAULT_USAGE_CONFIG, ...s.usageConfig },
      customProviders: s.customProviders ?? [],
      customThemes: s.customThemes ?? [],
      modelOverrides: s.modelOverrides ?? {},
      fallbackModel: s.fallbackModel ? normModel(s.fallbackModel) : '',
      plugins: s.plugins ?? {},
    }
    for (const [id, sch] of this.schemas) {
      const mine = out.plugins?.[id]
      if (mine && sch.gone?.some((k) => k in mine)) out.plugins = { ...out.plugins, [id]: Object.fromEntries(Object.entries(mine).filter(([k]) => !sch.gone!.includes(k))) }
    }
    setUsagePrices(out.usageConfig.priceOverrides)
    setModelConfig(out.customProviders, out.modelOverrides) // before anything reads a model id: splitModel/priceOf/capsOf use it
    // Dual read: a stored flat key wins (new builds keep it identical to plugins[id], so they only differ when an OLDER build wrote the flat key after a rollback; its write must not be lost); plugins[id] is the fallback.
    for (const [id, sch] of this.schemas) for (const f of sch.fields) {
      const v = s.plugins?.[id]?.[f.key]
      if (f.legacy && v !== undefined && (s as Record<string, unknown>)[f.legacy] === undefined) (out as unknown as Record<string, unknown>)[f.legacy] = v
    }
    Object.assign(out, this.managed.values) // the organization's values win over anything stored
    for (const k of ['theme', 'themeLight', 'themeDark', 'codeTheme'] as const) out[k] = currentThemeId(out[k]) // saved before a theme was renamed
    return out
  }

  /** Boot-time, idempotent: stored OpenAI ids that are no longer offered move to the OpenAI default; old cheap picks (reviewer, activity line) to the OpenAI background model. */
  migrateOpenAiModels(): void {
    const raw = kvGet(this.db, 'settings')
    const legacyAuto = !kvGet(this.db, 'reviewerAutoSentinel') // once: Automatic used to be stored as Haiku 5.5's own id, so that id then meant "unset"
    if (legacyAuto) kvSet(this.db, 'reviewerAutoSentinel', '1')
    if (!raw) { kvSet(this.db, 'settings_opus_56_migrated', '1'); return }
    const s = JSON.parse(raw) as Partial<Settings>
    const next = { ...s }
    if (s.model) next.model = migrateOpenAi(normModel(s.model))
    // Once: every save writes the whole blob, so the last default is stored whether or not it was picked. It follows the new default; picking it again afterwards sticks.
    if (!kvGet(this.db, 'settings_opus_56_migrated')) { if (next.model === PREVIOUS_DEFAULT_MODEL) next.model = DEFAULT_MODEL; kvSet(this.db, 'settings_opus_56_migrated', '1') }
    if (s.reviewerModel) next.reviewerModel = s.reviewerModel === REVIEWER_MODEL ? s.reviewerModel : legacyAuto && normModel(s.reviewerModel) === 'claude-cli:claude-haiku-5-5' ? REVIEWER_MODEL : migrateOpenAi(normModel(s.reviewerModel), true)
    if (JSON.stringify(next) !== JSON.stringify(s)) kvSet(this.db, 'settings', JSON.stringify(next))
  }

  /** Plugin ids that can never be disabled (wired by ctx); put() strips them from `disabledPlugins`. */
  lockedOn: () => string[] = () => []

  /** Merge a partial update; throws HttpError(400) when invalid (e.g. >20 rules or >1000 chars). `by: 'device'` (a paired phone): a plugin field changes only if its schema says `device: true`, else HttpError(403); that covers plugins[id][key] and the flat `legacy` alias alike. */
  put(patch: unknown, by: 'owner' | 'device'): Settings {
    // Clients PUT the whole Settings object back; halted is read-only here (see setHalted), so drop it rather than 400 every save.
    // webPages was removed (page maps are always on); an older client still sending it (or taskLocation, or voiceAckMs from the archived voice feature) is accepted and ignored.
    const { halted: _halted, webPages: _webPages, taskLocation: _tl, voiceAckMs: _va, ...rest } = (patch ?? {}) as Record<string, unknown>
    // An older client (phone, older desktop) may still send a removed theme in its whole-object PUT: coerce like the migration instead of 400ing the whole save. 'system' is a live theme again (follow the OS).
    if (typeof rest.theme === 'string' && rest.theme !== 'system' && REMOVED_THEMES.includes(rest.theme)) rest.theme = migrateTheme(rest.theme, false)
    const r = patchSchema.safeParse(patch && typeof patch === 'object' ? rest : patch)
    if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const locked = managedConflict(r.data as Record<string, unknown>, this.managed.values)
    if (locked) throw new HttpError(409, `"${locked}" is managed by your organization.`)
    const cur = this.get()
    if (r.data.disabledPlugins) { const l = this.lockedOn(); r.data.disabledPlugins = r.data.disabledPlugins.filter((i) => !l.includes(i)) }
    const { globalInstructions: old, ...loop } = r.data.loop ?? {}
    const np = loop.profile ?? old
    if (np !== undefined && np.length > PROFILE_MAX && np !== cur.loop.profile) throw new HttpError(400, `loop.profile: at most ${PROFILE_MAX} characters`)
    const { plugins: echoed, quickChecks: _qc, ...flat } = r.data
    // Whole-object PUT-backs echo plugins: drop unchanged entries so a removed schema field/plugin can't 400 every save (stored values are preserved below).
    const pp = echoed && Object.fromEntries(Object.entries(echoed).map(([id, vals]) => [id, Object.fromEntries(Object.entries(vals).filter(([k, v]) => !this.schemas.get(id)?.gone?.includes(k) && JSON.stringify(v) !== JSON.stringify(cur.plugins?.[id]?.[k])))]).filter(([, vals]) => Object.keys(vals as object).length)) as Record<string, Record<string, unknown>>
    const p = { ...flat, loop: { ...loop, ...(old !== undefined && loop.profile === undefined ? { profile: old } : {}) } }
    // Plugin settings: validate against the schemas (never silently accept), then keep flat legacy keys and plugins[id] in step both ways.
    const plugins = Object.fromEntries(Object.entries(cur.plugins ?? {}).map(([k, v]) => [k, { ...v }]))
    for (const [id, vals] of Object.entries(pp ?? {})) {
      const sch = this.schemas.get(id)
      if (!sch) throw new HttpError(400, `plugins.${id}: unknown plugin or no settings`)
      for (const [k, v] of Object.entries(vals)) {
        const f = sch.fields.find((x) => x.key === k)
        if (!f) throw new HttpError(400, `plugins.${id}.${k}: unknown setting`)
        const bad = badValue(f, v)
        if (bad) throw new HttpError(400, `plugins.${id}.${k}: ${bad}`)
      }
    }
    const flatNext: Record<string, unknown> = {}
    for (const [id, sch] of this.schemas) for (const f of sch.fields) {
      const pv = pp?.[id]?.[f.key], fv = f.legacy ? (p as Record<string, unknown>)[f.legacy] : undefined
      const curV = f.legacy ? (cur as unknown as Record<string, unknown>)[f.legacy] : plugins[id]?.[f.key]
      if (by !== 'owner' && !f.device && ((pv !== undefined && pv !== curV) || (fv !== undefined && fv !== curV))) throw new HttpError(403, 'Only the home device can do that')
      let v = pv !== undefined && pv !== curV ? pv : fv ?? pv // a changed plugins value wins over a stale PUT-back of the flat key
      if (f.kind === 'secret' && typeof v === 'string' && v && !v.startsWith('v1:') && this.sealRoot) v = seal(this.sealRoot, v) // a PUT-back of the stored value is already sealed
      if (v === undefined) { if (f.legacy && plugins[id]?.[f.key] !== undefined) plugins[id][f.key] = curV; continue } // resync a plugins copy left stale by an older build
      plugins[id] = { ...plugins[id], [f.key]: v }
      if (f.legacy) flatNext[f.legacy] = v
    }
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
      showBotToolCalls: p.showBotToolCalls ?? cur.showBotToolCalls,
      showCodeToolCalls: p.showCodeToolCalls ?? cur.showCodeToolCalls,
      codeTheme: p.codeTheme ?? cur.codeTheme,
      showBotNames: p.showBotNames ?? cur.showBotNames,
      docDiffs: p.docDiffs ?? cur.docDiffs,
      planFallback: p.planFallback ?? cur.planFallback,
      planOnly: p.planOnly ?? cur.planOnly,
      rerank: p.rerank ?? cur.rerank,
      healthDigest: { ...cur.healthDigest, ...p.healthDigest },
      telemetry: { ...cur.telemetry, ...p.telemetry },
      usageSources: { ...cur.usageSources, ...p.usageSources },
      usageConfig: { ...cur.usageConfig, ...p.usageConfig }, // each of the four members is written whole
      customProviders: p.customProviders ?? cur.customProviders,
      customThemes: p.customThemes ?? cur.customThemes, // whole list, like customProviders
      modelOverrides: p.modelOverrides ?? cur.modelOverrides, // whole map: a PUT-back or the editor sends the full set
      fallbackModel: p.fallbackModel ?? cur.fallbackModel,
      ...flatNext,
      plugins,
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

  /** The Bot's override, else the global model ('' = use default). `sid` is the chat of a turn: only that turn sees its own fast model. */
  modelFor(agent: Agent, sid?: string): string {
    const turn = sid ? this.turnModels.get(`${agent.id}|${sid}`)?.model : undefined
    if (turn && knownModelProvider(turn)) return normModel(turn)
    const own = agent.model ? normModel(agent.model) : ''
    return own && knownModelProvider(own) ? own : this.globalModel()
  }

  /** Every write of the blob (put, setHalted) lands here; ctx publishes it as the `settings` SSE event. */
  onChange?: (s: Settings) => void
  /** Set by createCtx: a local model id to use for background work when this provider has no key (and, for OpenAI, no ChatGPT plan), else undefined. */
  lowFallback?: (p: AnyProviderId) => string | undefined
  /** Set by the onboarding plugin: what to run instead of the default when it cannot run here (the Claude plan is off, or its Claude Code is too old to know the model), else undefined. Read only; nothing it returns is stored. */
  routeFallback?: () => string | undefined
  /** The model chats use when a Bot has none: the stored one. The default (Claude Opus) is read as the first connected route's model when the Claude plan is off, and as the newest Opus the installed Claude Code knows when that is an older one, so a first chat works with ChatGPT, a local server, Cursor or Grok. The stored value is never rewritten. */
  globalModel(): string {
    const m = this.get().model
    if (!knownModelProvider(m)) return DEFAULT_MODEL
    const n = normModel(m)
    return n === DEFAULT_MODEL ? this.routeFallback?.() ?? n : n
  }

  /** The ONE background model (stored as `reviewerModel`; the default value means "unset"): the owner's pick, else the low tier of the Bot's (or global) provider; when that provider is unusable and a local server runs, a local model. A local Bot stays on its own model; the Bot's own model is never changed. */
  lowModel(agent?: Agent): string {
    const r = this.get().reviewerModel
    if (r !== REVIEWER_MODEL && knownModelProvider(r)) return r
    const m = agent ? this.modelFor(agent) : this.globalModel()
    const p = providerOf(m)
    return p === 'local' ? m : this.lowFallback?.(p) ?? tierModel(p, 'low', m)
  }

  /** Transient: the model a single spoken turn runs on (same provider as the Bot, so its session continues), per Bot and chat so a concurrent chat neither inherits nor clears it. null clears it. */
  private turnModels = new Map<string, { model: string; by: string }>()
  setTurnModel(agentId: string, sid: string, model: string | null, by = 'turn'): void { if (model) this.turnModels.set(`${agentId}|${sid}`, { model, by }); else this.turnModels.delete(`${agentId}|${sid}`) }
  /** Clears a turn model; returns the plugin id that set it (the turn is on the fast model and is being handed to the Bot's own), else undefined. */
  dropTurnModel(agentId: string, sid: string): string | undefined { const k = `${agentId}|${sid}`; const by = this.turnModels.get(k)?.by; this.turnModels.delete(k); return by }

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
    const g = this.get().approvalModes[surface]
    // A chat's own level (agent.autonomy) replaces the global one, but never lifts a surface the owner blocked.
    return g === 'blocked' ? g : agent.approvalModes?.[surface] ?? (agent.autonomy ? autonomyPatch(agent.autonomy).approvalModes[surface] : g)
  }
  /** Whether the Auto classifier applies: the Bot's flag, but never when the level this chat shows is Ask first (it could allow what that level asks). */
  autoFor(agent: Agent): boolean {
    if (!agent.autoMode) return false
    const s = this.get(), level = agent.autonomy ?? (s.autonomyOverride ? undefined : s.autonomy)
    return level !== 'careful'
  }
  /** Whether this chat shows the Ask first step (Skip is Act; a custom approval override with no chat level is none of the steps). */
  askFirstFor(agent: Agent): boolean {
    const s = this.get(), level = agent.autonomy ?? (s.autonomyOverride ? undefined : s.autonomy)
    return !!level && chatStep(agent, level) === 'ask'
  }
  /** Whether the Bot decides reversible calls on its own: this chat's level, else the global one. */
  decideFor(agent: Agent): boolean { return agent.autonomy ? autonomyPatch(agent.autonomy).assistant.decide : this.get().assistant.decide }
  /** Whether auto-review runs for this chat: its level, else the global switch. */
  reviewFor(agent: Agent): boolean { return agent.autonomy ? autonomyPatch(agent.autonomy).autoReview.isEnabled : this.get().autoReview.isEnabled }
}
