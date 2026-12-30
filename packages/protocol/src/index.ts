// Shared types/constants. Encodes docs/SPEC.md sections 1-3. No runtime deps.
import type { BadgeId, BladePattern } from './botid.js'
import type { AccentId, ThemeSetting } from './themes.js'
import type { CustomTheme } from './customThemes.js'
import type { AvatarSpec, MateShape } from './avatar.js'
import type { CardModel, SettingsSchema } from './plugin.js'
import type { MissionView } from './missions.js'
import type { WorkflowRun } from './workflows.js'
import type { BrowserSource, BrowserSourceId } from './browsersources.js'

// ---- 1.6 Settings / Surface / Mode ----
export type Surface = 'host_shell' | 'host_read' | 'host_write' | 'box_shell' | 'automation_write' | 'subagent' | 'outbound' | 'writes' | 'computer' | 'browser'
export type Mode = 'auto-review' | 'always-allow' | 'needs-approval' | 'blocked'
export const SURFACES: Surface[] = ['host_shell', 'host_read', 'host_write', 'box_shell', 'automation_write', 'subagent', 'outbound', 'writes', 'computer', 'browser']
export const MODES: Mode[] = ['auto-review', 'always-allow', 'needs-approval', 'blocked']

export const DEFAULT_APPROVAL_MODES: Record<Surface, Mode> = {
  host_shell: 'needs-approval',
  host_read: 'needs-approval',
  host_write: 'needs-approval',
  box_shell: 'auto-review',
  automation_write: 'auto-review',
  subagent: 'always-allow',
  outbound: 'needs-approval',
  writes: 'auto-review',
  computer: 'needs-approval',
  browser: 'needs-approval',
}

// host_read/host_write titles are not in the original spec; chosen to match the pattern.
export const SURFACE_TITLES: Record<Surface, string> = {
  host_shell: 'Run a command on your local computer',
  host_read: 'Read files on your local computer',
  host_write: 'Write files on your local computer',
  box_shell: "Run a command on Tabs's computer",
  automation_write: 'Create or change a routine',
  subagent: 'Start a helper',
  outbound: 'Send or share something outside Tabs',
  writes: 'Use a connected app',
  computer: "Operate the Bot's screen",
  browser: 'Use the Tabs browser',
}

export const AUTO_REVIEW_LIMITS = { maxRules: 20, maxChars: 1000 } as const

/** Model ids are '<provider>:<id>'; a bare id is read as anthropic:<id>. */
/** Main model for a fresh install (Opus 5.6). Per-provider defaults live in server providers/models.ts TIERS. */
export const DEFAULT_MODEL = 'claude-cli:claude-opus-5-6'
/** The main model a fresh install had before it: a stored one moves to DEFAULT_MODEL once (settings.ts), later picks of it stay. */
export const PREVIOUS_DEFAULT_MODEL = 'claude-cli:claude-opus-5-5'
/** Previous default: a stored value equal to this was never chosen, so it still follows the provider in use. */
export const LEGACY_DEFAULT_MODEL = 'anthropic:claude-sonnet-5-5'
/** Error `code` (transcript error entries, notices, routine results) for a subscription-only model asked to do background work. Match this, never the message words. */
export const NEEDS_UNATTENDED_MODEL = 'needs_unattended_model'
/** GET /api/providers/background-model: the models that can do background work, the cheapest suitable one, and the stored Background model. */
export interface BackgroundModelInfo {
  options: { id: string; label: string }[]
  /** Preselected: the cheapest of the providers' low tiers (else the cheapest listed). Absent with no options. */
  suggested?: string
  /** The stored Background model (the REVIEWER_MODEL default = Automatic). */
  stored: string
  /** Legacy: always false (the attended-only OpenCode models are gone). */
  blocked: boolean
}
/** Stored `reviewerModel` meaning "Automatic": the background default of the provider in use (see TIERS). Not a model id, so every real model (Haiku included) can be picked. */
export const REVIEWER_MODEL = 'auto'
/** Places on the setup page. The server persists the open one; `welcome` is the top, `model` the Agents section, the rest a section id. */
export const ONBOARDING_STEPS = ['welcome', 'model', 'look', 'browser', 'projects', 'apps', 'phone', 'bot'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]
/** What GET /api/onboarding found already set up (the Agents section shows it). */
export interface OnboardingDetected { models: boolean }
export interface OnboardingStatus {
  /** True on a fresh data root until the owner finishes or skips, and again after "Run setup again". Never true for an existing install. */
  show: boolean; done: boolean; phoneDone?: boolean
  wizardStep: OnboardingStep; wizardSkipped: OnboardingStep[]
  detected: OnboardingDetected
}
/** `claude-cli` drives the owner's own CLI as a model (no API key): Claude plan in Settings > Models. */
export type ProviderId = 'anthropic' | 'openai' | 'fireworks' | 'local' | 'claude-cli'
export const PROVIDER_IDS: ProviderId[] = ['anthropic', 'openai', 'fireworks', 'local', 'claude-cli']
/** A built-in provider or an owner-defined one (`CustomProvider.id`). Records keyed by a built-in id stay `ProviderId`. */
export type AnyProviderId = ProviderId | (string & {})
/** Owner-defined OpenAI-compatible endpoint (Chat Completions). Model ids are '<id>:<model>'. The key is sealed server-side under `keyRef` and never returned. */
export interface CustomProvider {
  /** Slug, unique, never a built-in id. */
  id: string
  name: string
  /** http(s) base such as https://api.groq.com/openai/v1 (no trailing /chat/completions). */
  baseUrl: string
  /** Name of the sealed key record: always `custom:<id>`. */
  keyRef: string
  /** Model ids the owner added by hand (used when the endpoint's /models list fails or omits one). */
  models?: string[]
}
/** Owner corrections to what Tabs knows about one model, keyed by full model id. Prices are USD per 1M tokens. */
export interface ModelOverride { contextWindow?: number; vision?: boolean; reasoning?: boolean; priceIn?: number; priceOut?: number; tools?: boolean; documents?: boolean; parallelTools?: boolean; /** Tool results that carry an image reach the model. */ imageResults?: boolean; structuredOutput?: boolean }
export const CUSTOM_ID_RE = /^[a-z][a-z0-9-]{1,30}$/
/** The owner's own `claude` CLI sign-in, as the Claude plan backend sees it. `enabled`/`prewarm` are the plugin's switches (both default off). */
/** In-app `claude auth login`: needsCode only while the CLI is waiting for a pasted code. */
export interface ClaudePlanSignin { phase: 'idle' | 'waiting' | 'done' | 'failed'; needsCode?: boolean; url?: string; error?: string }
/** One rate-limit window the plan reported on a run (kind: five_hour, seven_day, seven_day_opus...). `percent` is 0-100 used; absent when the CLI sent no number. `label` is set when the CLI names the window itself. */
/** One rate-limit window of a subscription plan, as the picker's usage bars read it (any plan plugin fills it). `percent` is 0-100 used; `resetsAt` is epoch ms. */
export interface PlanWindow { kind: string; label?: string; percent?: number; resetsAt?: number }
export interface ClaudePlanWindow { kind: string; status: string; percent?: number; resetsAt?: number; label?: string }
export interface ClaudePlanStatus { state: 'not_installed' | 'signed_out' | 'expired' | 'signed_in'; plan?: string; method?: string; version?: string; enabled: boolean; prewarm: boolean; /** Every window the plan reports (the CLI's usage answer), else the last rate_limit_event per window. */ windows?: ClaudePlanWindow[]; /** While the plan is in use. */ modelList?: ClaudeModelList }
/** Where the Claude models a picker offers came from. */
export interface ClaudeModelList { /** How many Claude Code itself names; 0 = it has not said. */ listed: number; /** How many the app adds, because Claude Code does not name them. */ builtIn: number; /** When Claude Code last answered (ms). */ at?: number; /** The last time it was asked it did not answer: this is the list from `at`. */ failed?: true; /** The name of the model that runs while the main model is the default (DEFAULT_MODEL), because Claude Code is too old to name the default itself. */ defaultRuns?: string }
/** The coding engines a session can run on. Claude Code is the default; Codex is the plugin in plugins/codex-cli and Cursor (the `cursor-agent` CLI) is plugins/cursor-cli and Grok (the `grok` CLI, engine id `grok`) is plugins/grok-cli. Any other ACP agent is the `acp` engine (plugins/acp-engine, off until the owner turns it on). Records from the removed OpenCode and SDK-based Cursor (`cursor`) engines may still carry their old ids: read them as an unknown, read-only engine (engineLabel). */
export const CODE_ENGINES = ['claude-code', 'codex', 'cursor-cli', 'grok', 'acp', 'cursor'] as const // `cursor` = the Cursor SDK engine (plugins/cursor-engine, "Grok Build"): off until the owner signs in, unverified against the real SDK
export type CodeEngineId = (typeof CODE_ENGINES)[number]
/** Git hosts a coding session can open a pull/merge request on, each through its own official CLI (plugins/claude-code/forge). */
export type CodeForge = 'github' | 'gitlab' | 'bitbucket' | 'azure' | 'forgejo' | 'gitcafe' | 'tanstack' | 'origin'
export const CODE_FORGE_LABELS: Record<CodeForge, string> = { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket', azure: 'Azure DevOps', forgejo: 'Forgejo / Gitea', gitcafe: 'GitCafe', tanstack: 'TanStack Source', origin: 'Cursor Origin' }
export const CODE_ENGINE_LABELS: Record<CodeEngineId, string> = { 'claude-code': 'Claude Code', codex: 'Codex', 'cursor-cli': 'Cursor', grok: 'Grok', acp: 'Other agent', cursor: 'Cursor SDK' }
/** What a session's engine is called in copy; a record from before engines has none, and a removed engine (opencode, cursor, acp) shows its raw id. */
export const engineLabel = (s: { engine?: CodeEngineId }): string => CODE_ENGINE_LABELS[s.engine ?? 'claude-code'] ?? String(s.engine)
/** The stored engine as a current one: a removed engine's id reads as unset (Claude Code's built-in path). */
export const knownEngine = (e: unknown): CodeEngineId | undefined => ((CODE_ENGINES as readonly unknown[]).includes(e) ? (e as CodeEngineId) : undefined)
/** One configured "Other agent" as the Settings card sees it. `command` is display text (a preset's template or the custom line). */
export interface AcpAgentView { id: string; preset?: string; /** Set for a vendor profile (Antigravity, Pi, Kiro, Muse, fx): built against a fake agent, never run against the real one. */ unverified?: boolean; profile?: AcpProfileView; signIn?: string; project?: string; location?: string; launchArgs?: string; name: string; /** The owner's own display name; `name` is what to show (this, else the preset's label or the command). */ displayName?: string; enabled: boolean; command: string; installed: boolean; path?: string }
/** What Settings shows for a vendor profile: the sign-in methods it offers, the permission modes it supports and a plain note. */
export interface AcpProfileView { signInMethods?: { id: string; label: string; hint: string; needsProject?: boolean }[]; modes: string[]; note: string; launchArgs?: boolean }
export interface AcpAgentsRes { agents: AcpAgentView[]; presets: { id: string; label: string; command: string; unverified?: boolean; profile?: AcpProfileView }[] }
/** One validated ACP Registry entry for "Browse agents". `install` is the command the owner runs in Terminal; Tabs never runs it. */
export interface AcpRegistryEntry { id: string; name: string; description: string; version: string; command: string; args: string[]; install: string; installed: boolean }
export interface AcpRegistryRes { entries: AcpRegistryEntry[]; /** Set when entries were left out on purpose (agents Tabs connects natively). */ note?: string }
/** PUT /api/acp/agents: the whole list. A preset entry carries no command; a custom one carries a local command line. */
export interface AcpAgentInput { id?: string; preset?: string; name?: string; command?: string; signIn?: string; project?: string; location?: string; launchArgs?: string; enabled: boolean }
/** What Settings > Coding shows about the Codex CLI. `ready` = installed and signed in (ChatGPT account or API key). */
export interface CodexStatus { state: 'not_installed' | 'signed_out' | 'ready' | 'error'; version?: string; path?: string; /** Plain sentence for the owner when not ready. */ hint?: string; /** How Codex is signed in. A ChatGPT sign-in only runs attended chats. */ auth?: 'chatgpt' | 'apiKey'; plan?: string; /** The ChatGPT plan's rate-limit windows (5-hour, weekly), when signed in with ChatGPT and Codex reported them. */ windows?: PlanWindow[]; enabled: boolean; /** The models Codex offers (empty until it is installed). Ids are Codex's own, e.g. `gpt-5.1-codex`. */ models: { id: string; label: string; isDefault?: boolean }[] }
/** What Settings shows about the Cursor CLI (`cursor-agent`). `ready` = installed and signed in with the owner's own Cursor login. */
export interface CursorStatus { /** Quota windows parsed from the CLI's status text; unverified against the real CLI. */ windows?: PlanWindow[]; state: 'not_installed' | 'signed_out' | 'ready' | 'error'; version?: string; path?: string; /** Plain sentence for the owner when not ready. */ hint?: string; /** The signed-in account's email, when `cursor-agent status` shows one. */ account?: string; enabled: boolean; /** The models the CLI lists (`auto` when it lists none). */ models: { id: string; label: string; isDefault?: boolean }[] }
/** What Settings shows about the Grok CLI (`grok`). The same shape as the Cursor one: `ready` = installed and signed in with the owner's own login. */
export type GrokStatus = CursorStatus
/** In-app Codex sign-in (device code): the owner opens `url`, enters `code`, and Codex stores its own login. Tabs never sees the token. */
export interface CodexLogin { phase: 'idle' | 'waiting' | 'done' | 'failed'; url?: string; code?: string; error?: string }
export type BillingSource = 'subscription' | 'api_key' | 'local'
/** Why a ChatGPT-plan-eligible call went to the API key instead. */
export type PayReason = 'image' | 'not_on_plan' | 'plan_limit' | 'plan_signed_out' | 'no_plan'
export interface ModelInfo { id: string; label: string; contextWindow?: number; /** Reported by the endpoint's model list, when it says. */ vision?: boolean; /** Tool-call support, when the model list says. */ tools?: boolean; /** USD per 1M tokens, when the endpoint's model list says. */ priceIn?: number; priceOut?: number; hint?: string; /** Picker section; absent = ungrouped. */ group?: 'latest' | 'older'; /** e.g. '$2 / $10 per 1M' (shown in Dev mode). */ price?: string; /** Which connection pays if this row is chosen. */ pays?: 'plan' | 'key' | 'local'; /** Only on `ProviderInfo.unavailable` rows: why it cannot be picked yet. */ unavailable?: string }
/** `GET /api/providers/caps?model=`: what Tabs believes about one model, after the owner's overrides. `from` says where each value came from. */
export type CapSource = 'override' | 'provider' | 'built-in'
export interface ModelCapsInfo {
  model: string
  contextWindow: number
  vision: boolean
  /** False when nothing (owner, model list, known family) says whether the model reads images: `vision` is then false and the picker says "unknown". */
  visionKnown: boolean
  documents: boolean
  tools: boolean
  parallelTools: boolean
  /** Tool results that carry an image reach the model. */
  imageResults: boolean
  structuredOutput: boolean
  reasoning: boolean
  promptCache: boolean
  priceIn?: number
  priceOut?: number
  from: {
    contextWindow: 'override' | 'provider' | 'built-in' | 'default'; vision: 'override' | 'provider' | 'built-in' | 'unknown'; reasoning: 'override' | 'built-in'; price: 'override' | 'provider' | 'built-in' | 'none'
    tools: CapSource; documents: CapSource; parallelTools: CapSource; imageResults: CapSource; structuredOutput: CapSource
  }
}
/** `id` of a model here is the full '<provider>:<id>'. */
export interface ProviderInfo {
  id: AnyProviderId
  name: string
  /** Owner-defined provider (Settings › Models › Add provider). */
  custom?: boolean
  baseUrl?: string
  connected: boolean
  source: 'env' | 'settings' | null
  last4?: string
  error?: string
  /** Usable models. Never contains an `unavailable` row. */
  models: ModelInfo[]
  /** Models this provider would offer with a key, shown disabled. Not usable anywhere: only the picker reads this. */
  unavailable?: ModelInfo[]
}

export interface AutoReviewSettings {
  isEnabled: boolean
  allowInstructions: string[]
  blockInstructions: string[]
}
export type ToolPolicy = 'allow' | 'ask' | 'block'
export type Effort = 'low' | 'medium' | 'high'
/** One chat's own model and thinking effort (chatprefs plugin). A missing field follows the Bot (its model, else Settings; effort from Settings). */
export interface ChatPrefs { model?: string; effort?: Effort }
/** GET/PUT /api/agents/:id/chatprefs: this chat's picks plus what each one falls back to. */
export interface ChatPrefsView extends ChatPrefs { botModel: string; botEffort: Effort; /** false: this chat's model is on a provider that is no longer connected (turns use the Bot's own). */ usable?: false }
export interface KeyRule { command: string; key: string; when?: string }
/** Interface languages: `system` follows the computer; `en-XA` is the pseudo-locale (accented, 30% longer) for spotting untranslated and clipped text. Add a real catalog id here and in desktop shared/i18n/locales.ts. */
export const UI_LANGUAGES = ['system', 'en', 'es', 'de', 'fr', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'sv', 'zh-Hans', 'en-XA'] as const
export type UiLanguage = (typeof UI_LANGUAGES)[number]

export interface Settings {
  model: string
  /** Machine id of the default agent box (where host tools run); null = the home computer. */
  agentBox: string | null
  /** Default for "Run work on" (a Bot's own choice or specific machine beats it). */
  runOn: RunOnSetting
  /** Unverified, off by default: with two or more computers that have the same project, a new coding session starts on the one with the most free CPU and memory (see LoadWeight). */
  loadBalancing: boolean
  /** Per computer (machine id): how often load balancing picks it. A missing id is `normal`. */
  loadWeights: Record<string, LoadWeight>
  /** Owner-chosen name of this server instance ("sliger-ubuntu"); '' = the computer's own host name. Read through instanceNameOf(). */
  instanceName: string
  /** The Background model (stored key kept from the old reviewer setting): titles, activity line, memory, quick checks, auto-approval, routing, workers. The default value means "the Bot's provider low tier" (server lowModel). */
  reviewerModel: string
  effort: Effort
  /** '' = follow the system zone; an IANA name = fixed choice. Read through resolveTimezone(). */
  timezone: string
  theme: ThemeSetting
  /** The themes System mode uses: the light one while the OS is light, the dark one while it is dark (a theme with that base). */
  themeLight: string
  themeDark: string
  /** Themes the owner made or imported (Settings > Appearance > Create theme). Their ids (`custom-...`) are valid theme, themeLight and themeDark values. */
  customThemes: CustomTheme[]
  /** Liquid Glass: frosted, reflective chrome (html.glass). Off keeps the classic look untouched. */
  liquidGlass: boolean
  /** Glass opacity, 40..100 (80 = reference). Only used while liquidGlass is on. */
  glassOpacity: number
  /** Text and border contrast, 50-200 percent (100 = the theme as designed). Works with Liquid Glass on or off. */
  contrast: number
  /** Panel animations: how long the sidebar and Stage take to slide in or out, 0..400 ms (200 = default). Reduced motion still wins. */
  panelAnimation: number
  /** Voice page: transcribe while recording so the text is ready sooner. */
  voiceStreaming: boolean
  /** Voice page: live call transcription over the server's realtime socket (OpenAI gpt-live-transcribe). Off by default and unverified: Tabs stores no OpenAI key to test it with. Apple on-device speech stays the phone's default. */
  voiceLive: boolean
  /** Voice page: where local speech recognition runs. `auto` uses the GPU and falls back to the CPU after one GPU error. */
  voiceDevice: VoiceDevice
  /** Voice page: how long the speech model stays in memory while idle. */
  voiceIdleUnload: VoiceIdleUnload
  /** Voice page: the dictation language, `auto` to detect it (the English-only models always use English). */
  voiceLanguage: string
  /** Voice page, Talk mode: listen all the time (hands-free) or only while the push-to-talk key is held. */
  talkListen: TalkListen
  /** Voice page, Talk mode: the macOS voice that reads replies; '' picks the most natural installed one. */
  talkVoice: string
  /** Voice page, Talk mode: spoken words per minute (TALK_WPM_MIN..TALK_WPM_MAX). */
  talkWpm: number
  /** Voice page, Talk mode: the longest pause (ms) that still counts as part of one turn. */
  talkSilenceMs: number
  /** Voice page, Talk mode: start a call when you say "Hey Tabby" (on-device recognition, macOS only). */
  talkWake: boolean
  fontFamily: 'system' | 'inter' | 'serif' | 'mono'
  density: 'compact' | 'default' | 'comfortable'
  /** `default` = the system accent in Dark and Light and the theme's own elsewhere; `system` = the macOS accent in every theme; `ink` = the old near-black or near-white. */
  accent: 'default' | 'system' | 'ink' | AccentId
  radius: 'default' | 'sharp' | 'round'
  chatWidth: 'narrow' | 'default' | 'wide' | 'full'
  /** Width of an HTML preview card: the chat column, wider, or the full pane. */
  htmlPreviewWidth: 'chat' | 'wide' | 'full'
  /** Interface language: the system's (first match of the computer's languages, else English) or a catalog id (UI_LANGUAGES). English is the source and the default fallback. */
  language: UiLanguage
  /** Clock style of message times: the system's, 12-hour or 24-hour. */
  timestampFormat: 'system' | '12h' | '24h'
  /** Plan-usage bars show what is left or what is used. */
  usageShows: 'used' | 'remaining'
  /** What a screen reader hears from the open chat: status only, status and finished messages, or every step too. */
  screenReaderAnnouncements: 'status' | 'messages' | 'everything'
  /** Start the window title with the open chat's status ("Needs approval") and name. */
  screenReaderWindowTitle: boolean
  /** Off: code and the terminal share the code font and the prompt follows the interface font. On: three separate fonts. */
  separateFonts: boolean
  /** Prompt box text size in px, 12..20 (15 is the look from before this setting). */
  promptFontSize: number
  /** Code text size in px, 10..18 (code blocks, diffs, file previews). */
  codeFontSize: number
  /** CSS family names; '' = the default. */
  promptFontFamily: string
  codeFontFamily: string
  terminalFontFamily: string
  /** Smooth (antialiased) text on macOS; off uses the system's default rendering. */
  fontSmoothing: boolean
  /** Wrap long lines in code blocks, diffs and file previews by default. */
  codeWordWrap: boolean
  /** Ask before deleting a Bot or a crew from the sidebar menu. */
  confirmDelete: boolean
  /** Ask before a pinned Bot, site or coding session is unpinned (off by default). */
  confirmUnpin: boolean
  /** Ask before a coding session is settled (archived) (off by default). */
  confirmArchive: boolean
  /** Mark a development or nightly build: the window artwork, a version pill, or nothing. */
  envBadge: 'pill' | 'artwork' | 'none'
  /** One side-panel width for every Bot, instead of one per Bot. */
  sharedPanelWidth: boolean
  /** Composer context: keep the coding composer's host, workspace and branch controls after the session has started (before its first message they always show). */
  keepComposerContext: boolean
  /** Which side of the chat the ⌘I Stage sits on (the Bot rail stays at the window's left). */
  stageSide: 'right' | 'left'
  /** Keep the Mac awake (no app suspension) while any Bot run or coding session is active. */
  keepAwake: boolean
  /** Which release track the desktop app follows: Stable, or Nightly (prereleases). */
  updateChannel: UpdateChannel
  /** Look up newer versions of the coding CLIs (Claude Code, Codex, Cursor, Grok); off sends nothing to the network. */
  providerUpdateChecks: boolean
  /** Update an outdated coding CLI by itself once its release is a day old and no Bot or session is working. */
  autoUpdateProviders: boolean
  /** Cmd+Q needs a hold or a double press (Chrome's Warn Before Quitting). Off by default: a Mac app quits on Cmd+Q. */
  warnBeforeQuit: boolean
  /** With the switch above on: `hold` = hold Cmd+Q or press it twice (today's behaviour), `double` = press it twice only. */
  quitMode: 'hold' | 'double'
  /** Seconds between reads of the Mac's power state (battery, Low Power Mode, screen lock) that background work follows. */
  powerCheckSeconds: 15 | 30 | 60 | 120 | 300
  /** Balanced indexes on mains and trickles on battery; battery saver also pauses indexing on battery; performance ignores battery. */
  powerProfile: 'balanced' | 'performance' | 'battery'
  /** Pause background indexing while the screen is locked. */
  pauseWhenLocked: boolean
  /** Pause background indexing while macOS Low Power Mode is on. */
  pauseWhenLowPower: boolean
  /** Minutes between background checks of each coding engine's CLI (sign-in, version, models). The power profile scales it. */
  providerCheckMinutes: 1 | 2 | 5 | 10 | 30
  /** The Browser tab's search engine for words typed in the address bar, ⌘T and ⌘N. */
  searchEngine: SearchEngineId
  /** The address of the "Custom" search engine, with `%s` for the query (http or https). Empty until set. */
  searchTemplate: string
  /** The address bar asks the search engine for suggestions as you type (sends the typed text to that engine). */
  searchSuggestions: boolean
  /** Always show full URLs: the address bar keeps the scheme, host and path when idle (Chrome's option of that name). */
  showFullUrls: boolean
  /** Chrome's "Show home button": Home sits between Reload and the address bar. */
  showHomeButton: boolean
  /** Where Home goes in the same tab (http or https). Empty: the New tab page. */
  homepage: string
  /** Floating preview (Auto-show floating preview): a page a Bot opens floats over the chat as a mini player, and hiding the Stage floats its front browser tab. Off by default. */
  autoFloatPreview: boolean
  /** Where a page a Bot or coding session opens shows up while that Bot or session is on screen. 'beside' becomes floating for Bot pages with autoFloatPreview on. */
  agentPages: 'beside' | 'floating' | 'off'
  /** Always show the bookmarks bar under the toolbar of Browser tabs (Chrome's Cmd+Shift+B). Off: the bar shows on the New tab page only. */
  showBookmarksBar: boolean
  /** Chrome's Memory Saver for owner Browser tabs: a tab left alone for `memorySaverMinutes` is freed (address, title, icon and scroll kept) and reloads when opened. Never a tab that plays audio, holds unsent form input, or is shared with or handed to a Bot. On by default, as in Chrome. */
  memorySaver: boolean
  memorySaverMinutes: number
  /** Default page zoom of Browser tabs, in percent (Chrome's list, 25 to 500). A site zoomed on its own keeps its level. */
  browserZoom: number
  /** Browser tab screen recording (the owner's, and a Bot's recording_start): frames per second, and whether the owner's recordings draw pressed keys (never in password fields) and mouse presses. */
  browserRecordingFps: 30 | 60
  browserRecordingOverlays: boolean
  /** What a new Browser tab's device toolbar starts as: 'fill' (no toolbar) or a preset's name (shared/devices.ts in the desktop app). */
  browserDevice: string
  /** The colour scheme a Browser tab's pages see until the tab menu says otherwise. */
  browserAppearance: 'system' | 'light' | 'dark'
  /** Saved page captures (browser-artifacts) older than this many days are deleted on the next capture. */
  browserArtifactsAfterDays: number
  /** Chat message bubbles: auto = on unless Dev mode. */
  messageBubbles: 'auto' | 'on' | 'off'
  /** Tool-call rows in Bot and Crew chats. Off (the default) hides them; messages, media, errors and approvals always show. */
  showBotToolCalls: boolean
  /** Work rows (commands, edits, subagents) in a Claude Code / Codex coding tab. Off hides them; messages, media, errors and approvals always show. */
  showCodeToolCalls: boolean
  /** Theme of the coding tabs, separate from the app's: `pair:<family>` (its light or dark half, as the app is), a theme id (built-in or `custom-...`), or '' to follow the app. */
  codeTheme: string
  /** Which Bot-chat tool calls stay in the transcript while they are shown: all, or only the ones that failed or are still running ("Hide successful"). */
  toolCallFilter: 'all' | 'failures' | 'zen'
  /** Only failed and running tool calls, per surface, while they are shown. Unset: follows `toolCallFilter` === 'failures'. */
  botToolFailuresOnly?: boolean
  codeToolFailuresOnly?: boolean
  /** While a turn runs, Enter hands the message to it (steer) or waits for the turn's end (queue). */
  followUpDefault: 'steer' | 'queue'
  /** Clicking a subagent in a coding transcript opens its timeline as a tab beside the session (`tab`) or expands it in place (`main`); ⌘/Ctrl-click or middle-click does the other. */
  subagentClick: 'tab' | 'main'
  /** Images are shrunk to 2000 px before they are sent; off keeps originals up to 10 MB. */
  resizeImages: boolean
  /** Installed skills of the Bot show in the slash menu. */
  slashSkills: boolean
  /** Skill names hidden from the `$` and `/` menus and from the agents (Claude Code, Codex and Bots). */
  disabledSkills: string[]
  /** Opening a chat lands on your last message instead of the newest. */
  openAtLastMessage: boolean
  /** Composer send key: Enter; ⌘/Ctrl+Enter only once the text has a second line; or always ⌘/Ctrl+Enter. Shift+Enter is always a newline. */
  sendShortcut: 'enter' | 'modMultiline' | 'mod'
  /** Bot replies while they stream: wait for the whole reply, or show each finished paragraph or code block as it completes. */
  responseStreaming: 'full' | 'paragraph'
  /** A paste of 32 KiB or more becomes a text-file attachment (⌘/Ctrl+Shift+V pastes it inline). */
  largePasteAttach: boolean
  /** The Bot chat's message box. 'simple' (default): + , the text and Send on one line; mode, model and context live in the + menu and show as chips only when they need a look. 'full' keeps all three in a row under the text. */
  composerControls: 'simple' | 'full'
  /** The composer shows Markdown live (styled, markers revealed at the caret, list and code-fence helpers); the agent still receives the exact Markdown. Off is the plain text box. */
  richComposer: boolean
  /** An API key pasted into the composer becomes a chip to save to the vault instead of text (⌘/Ctrl+Shift+V skips the check). */
  secretPasteGuard: boolean
  /** Ctrl+Tab steps through tabs by last visit with a list that stays open while Ctrl is held (off: strip order, as Chrome does). Ctrl+Alt+Tab always does. */
  recentSwitcher: boolean
  /** Where a link clicked in chat or a terminal opens: a Browser tab beside the chat (default) or the system browser. Alt-click and middle-click use the other one. */
  openLinksIn: 'tab' | 'system'
  /** Pre-split name of the two above (one switch for both surfaces); read as their fallback only. */
  showToolCalls?: boolean
  /** Name of the Bot above the first message of each run of its replies in a Bot chat (crew chats always label speakers). */
  showBotNames: boolean
  /** Show a diff (agent name, time, step through, revert) for each agent edit of a document or canvas. Versions are kept either way. */
  docDiffs: boolean
  /** Style guide bots follow when building canvases (canvas_style). `custom` uses dashboardStylePrompt. */
  dashboardStyle: 'apple-hig' | 'editorial' | 'terminal' | 'boathouse' | 'custom'
  dashboardStylePrompt: string
  /** Sites web_fetch, web_search and Chrome skip approval on, even after untrusted content was read. `github.com` covers every subdomain. */
  trustedDomains: string[]
  /** Coding model picker: model ids shown first (favorites), left out of the menu (hidden), and extra ids typed in (custom). */
  codeModelFavorites: string[]
  codeModelHidden: string[]
  codeCustomModels: string[]
  /** What a coding session does at a usage limit that names a reset time: 'resume' sends it on at that time, 'snooze' holds it until the owner resumes, 'off' ends the turn with the error. */
  codeLimitRecovery: 'resume' | 'snooze' | 'off'
  /** How much of the earlier conversation a coding session handed over or forked carries, in tokens (1024 to 64000). */
  codeHandoffTokens: number
  /** Once the database passes 1 GB, delete tool calls and their output from coding sessions quiet for 30 days. Messages stay. */
  codeDeleteOldTools: boolean
  /** Model id a new coding session starts on while its engine's plan is out of usage; empty = none. */
  codeFallbackModel: string
  /** Claude Code auto-compact threshold in tokens; 0 leaves it to Claude Code. */
  codeAutoCompact: number
  /** Compacting a long (over 200k tokens) idle session: 'on-return' when the owner next writes, 'before-expiry' just before the prompt cache lapses, 'never'. */
  codeIdleCompaction: 'never' | 'on-return' | 'before-expiry'
  /** After a turn of the owner's coding session, predict the next message (Claude Code, Codex). Costs one model call per turn. */
  codeSuggestPrompt: boolean
  /** How the coding model chip shows the effort: its name or level bars. */
  codeEffortDisplay: 'label' | 'bars'
  /** Terminal text size in pixels, 8 to 20. */
  terminalFontSize: number
  /** Ask before closing a terminal that may still be running something. */
  terminalConfirmClose: boolean
  /** Screen-reader mode of the terminal: xterm announces the visible rows, the current line and the caret. */
  terminalScreenReader: boolean
  autoReview: AutoReviewSettings
  approvalModes: Record<Surface, Mode>
  /** One-knob preset for approvalModes + assistant.decide. PUTting a different level applies it (see `autonomyPatch`); the same level is a no-op. */
  autonomy: Autonomy
  /** Advanced: false = decide, auto-review and approvalModes follow `autonomy`; true = the owner sets them by hand. */
  autonomyOverride: boolean
  /** Global per-tool override keyed by full tool name; missing = the plugin's default. */
  toolPolicy: Record<string, ToolPolicy>
  /** Capability slot -> provider id; a missing slot uses its default. */
  capabilities: Partial<Record<SlotId, string>>
  budget: PhoneAlerts
  halted: boolean
  /** Plugin ids the owner turned off for the whole app (`core` and `packages` cannot be). */
  disabledPlugins: string[]
  /** Plugin catalog source: `owner/repo[@ref][/path]` on GitHub; '' = none. */
  pluginCatalog: string
  /** Install plugins that Tabs did not sign. Off by default; a bad signature is refused either way. */
  allowUnsignedPlugins: boolean
  /** Durable workflows (Labs): TypeScript files in the workflows folder run as journaled runs. Off by default; runs pause while off. */
  workflowsEnabled: boolean
  /** Keybinding file: owner rules over the default chords (desktop/src/shared/keybindings.ts). One rule per command, last wins; a command written "-id" unbinds it. `when` is a context like "!typing && !terminal". */
  keybindings: KeyRule[]
  /** Owner switch for the one unauthenticated route (`POST /hooks/:id`). On by default; the owner can turn it off. */
  allowWebhooks: boolean
  /** Accept webhooks that a relay held while this computer was off (POST /api/routines/webhook/replay). Off by default; needs a relay, which is not part of Tabs. */
  holdWebhooks: boolean
  /** Let a routine carry a gate script (a shell command that decides whether a timed run happens). Off by default. */
  routineGateScripts: boolean
  /** Let a coding session's agent create and manage scheduled tasks (schedule_task). Off by default. */
  agentSchedules: boolean
  /** v3 L8. Model + effort stay at the top level (above). */
  loop: LoopSettings
  /** How much of the prompt goes to memory, files and tools (Dev mode › Context). Per-Bot overrides: `Agent.context`. */
  context: ContextSettings
  /** Dev mode › Crew and the main Bot's routing. */
  crew: CrewSettings
  /** Simple chat's live "what it's doing" line (Dev mode › Models). */
  activity: ActivitySettings
  /** Dev mode › Approvals: the Bot approves its own tool calls except the danger list. */
  assistant: AssistantSettings
  /** Cheap yes/no helper for review, routing and gates. Off: those go straight to the regular reviewer or the owner. */
  /** When the ChatGPT plan limit is hit, use the OpenAI API key. Default on. */
  planFallback: boolean
  /** Never bill the API key while signed in to the ChatGPT plan; stop with a message instead. Default off. */
  planOnly: boolean
  /** Reorder the top retrieval hits with a local llama.cpp reranker. Off by default; search is unchanged when no model is configured. */
  rerank: boolean
  /** Dev mode › Health: one inbox item a day when failures in the last 24 h reach `threshold`. Off by default. */
  healthDigest: HealthDigestSettings
  /** Diagnostics > OpenTelemetry export: OTLP/HTTP endpoints (empty = that signal is not sent). Read at server start; environment variables win. */
  telemetry: TelemetrySettings
  /** Usage > Limits: outside quota sources and banked reset credits. Both off by default; unverified against the real services. */
  usageSources: UsageSourcesSettings
  /** Usage page: price overrides, model aliases, model filter, history retention. */
  usageConfig: UsageConfig
  /** Owner-defined OpenAI-compatible providers. Written only by the owner (providers routes); keys live sealed, never here. */
  customProviders: CustomProvider[]
  /** Per-model corrections (context window, vision, reasoning, prices). Dev mode › Models › Model details. */
  modelOverrides: Record<string, ModelOverride>
  /** Model to retry once on when the chosen one is unavailable (network, 5xx, overloaded, rate limit). '' = none. */
  fallbackModel: string
  /** Plugin-owned settings by plugin id (see SettingsSchema). Additive; legacy flat keys stay mirrored for older builds. */
  plugins?: Record<string, Record<string, unknown>>
}
export interface HealthDigestSettings { enabled: boolean; threshold: number }
export const DEFAULT_HEALTH_DIGEST: HealthDigestSettings = { enabled: false, threshold: 5 }
export interface UsageSourcesSettings { enabled: boolean; resetCredits: boolean }
export const DEFAULT_USAGE_SOURCES: UsageSourcesSettings = { enabled: false, resetCredits: false }
export interface TelemetrySettings { tracesUrl: string; metricsUrl: string; logsUrl: string }
export const DEFAULT_TELEMETRY: TelemetrySettings = { tracesUrl: '', metricsUrl: '', logsUrl: '' }
/** Usage page settings: price overrides (USD per 1M tokens), alias model ids merged into another model's totals, a model include/exclude filter, and how long the per-call ledger is kept. */
export interface UsagePriceOverride { in: number; out: number; cacheRead?: number; cacheWrite?: number }
export interface UsageConfig {
  priceOverrides: Record<string, UsagePriceOverride>
  aliases: Record<string, string>
  filter: { mode: 'off' | 'include' | 'exclude'; models: string[] }
  /** Days of per-call history kept; 0 = forever. */
  retentionDays: number
}
export const DEFAULT_USAGE_CONFIG: UsageConfig = { priceOverrides: {}, aliases: {}, filter: { mode: 'off', models: [] }, retentionDays: 90 }
export const USAGE_RETENTION_OPTIONS = [30, 60, 90, 180, 365, 0] as const
/** Actions that still need the owner, even when the Bot decides other approvals. Editable in Dev mode. */
export const DANGER_IDS = ['delete-outside', 'force-push', 'send', 'payment', 'secrets', 'system', 'permanent-delete', 'account-security'] as const
export type DangerId = (typeof DANGER_IDS)[number]
export const DANGER_LABELS: Record<DangerId, string> = {
  'delete-outside': 'Deleting files outside the workspace',
  'force-push': 'Force pushes and hard resets',
  send: 'Sending as you (emails, messages, posts, invites to other people)',
  payment: 'Money and payments',
  secrets: 'Passwords and secrets',
  system: 'System-level changes',
  'permanent-delete': 'Permanent deletion (cannot be undone)',
  'account-security': 'Account and security changes',
}
export interface AssistantSettings {
  /** True: auto-approve tool calls that are not on the danger list. */
  decide: boolean
  /** Enabled danger ids. A call that matches still needs the owner. */
  danger: DangerId[]
}
export const DEFAULT_ASSISTANT: AssistantSettings = { decide: true, danger: [...DANGER_IDS] }

export const AUTONOMY_LEVELS = ['high', 'balanced', 'careful'] as const
export type Autonomy = (typeof AUTONOMY_LEVELS)[number]
/**
 * What each level sets. high: the Bot decides, every surface always-allow (sends and payments still force a card; the danger list too under Ask/Auto, but Skip waives it unless outside content is in play).
 * balanced: the Bot decides, writes/outbound go through auto-review. careful: nothing is decided for the Bot.
 * Auto-review is on for high/balanced (the more autonomous side: off falls back to asking the owner) and off for careful.
 */
export function autonomyPatch(level: Autonomy): { autonomy: Autonomy; assistant: { decide: boolean }; autoReview: { isEnabled: boolean }; approvalModes: Record<Surface, Mode> } {
  const all = (m: Mode) => Object.fromEntries(SURFACES.map((s) => [s, m])) as Record<Surface, Mode>
  if (level === 'careful') return { autonomy: level, assistant: { decide: false }, autoReview: { isEnabled: false }, approvalModes: all('needs-approval') }
  if (level === 'balanced') return { autonomy: level, assistant: { decide: true }, autoReview: { isEnabled: true }, approvalModes: { ...DEFAULT_APPROVAL_MODES, writes: 'auto-review', outbound: 'auto-review' } }
  return { autonomy: level, assistant: { decide: true }, autoReview: { isEnabled: true }, approvalModes: all('always-allow') }
}

/**
 * The one permission scale (composer chip, Settings > Privacy, iPhone). Each step is an Autonomy level; Plan is a separate toggle.
 * A chat's step = Skip on -> act, else its own override, else the global level. `autoMode` is an internal classifier flag and never defines the step.
 */
export const PERMISSION_STEPS = [
  { id: 'ask', label: 'Ask first', autonomy: 'careful', desc: 'Asks before every write or send.' },
  { id: 'review', label: 'Auto (review, then act)', autonomy: 'balanced', desc: 'A reviewer checks writes and sends.' },
  { id: 'act', label: 'Act on its own', autonomy: 'high', desc: 'Runs without asking, except sending as you, payments, force pushes and saved secrets.' },
] as const
export type PermissionStep = (typeof PERMISSION_STEPS)[number]['id']
export const stepOfAutonomy = (l: Autonomy): PermissionStep => PERMISSION_STEPS.find((s) => s.autonomy === l)!.id
export const autonomyOfStep = (s: PermissionStep): Autonomy => PERMISSION_STEPS.find((x) => x.id === s)!.autonomy
export const nextPermissionStep = (s: PermissionStep): PermissionStep => PERMISSION_STEPS[(PERMISSION_STEPS.findIndex((x) => x.id === s) + 1) % PERMISSION_STEPS.length]!.id
export const ACT_ON_OWN_CONFIRMATION_COPY = 'The Bot will run tools without asking in this chat except sending as you, payments, force pushes / hard resets and saved secrets, and anything done after it reads outside content (mail, web pages, fetched files). Routines and background runs still ask.'
export const needsActConfirmation = (from: PermissionStep, to: PermissionStep): boolean => from !== 'act' && to === 'act'
/** The step a chat shows: act when Skip is on, else its override, else the global level; Auto only while the reviewer (`autoMode`) is on. */
export function chatStep(a: { autonomy?: Autonomy; skipPermissions?: boolean; autoMode?: boolean } | undefined, global: Autonomy): PermissionStep {
  if (a?.skipPermissions) return 'act'
  const step = a?.autonomy ? stepOfAutonomy(a.autonomy) : stepOfAutonomy(global)
  return step === 'review' && a?.autoMode === false ? 'ask' : step // Auto means the reviewer is on: Normal (reviewer off) reads as Ask first
}
/** Agent patch that sets a chat's step: the override plus the two enforcement flags it drives (review = the Auto classifier). It always clears Skip permissions, which is its own switch (`skipPatch`). */
export const chatStepPatch = (s: PermissionStep): { autonomy: Autonomy; skipPermissions: boolean; autoMode: boolean } => ({ autonomy: autonomyOfStep(s), skipPermissions: false, autoMode: s === 'review' })
/** Agent patch for Skip permissions: never asks (sends as you, payments and saved secrets still ask). Skip rides on the 'high' level, as the server keeps it when only the flag is patched. */
export const skipPatch = (): { autonomy: Autonomy; skipPermissions: boolean; autoMode: boolean } => ({ autonomy: 'high', skipPermissions: true, autoMode: false })

export interface ActivitySettings {
  enabled: boolean
}
export type ConciergeMode = 'off' | 'suggest' | 'auto'
export interface CrewSettings {
  /** Whether the main Bot routes to other Bots and crews: Off, Suggest only, Auto. */
  concierge: ConciergeMode
}
export const DEFAULT_CREW_SETTINGS: CrewSettings = { concierge: 'auto' }
export interface LoopSettings {
  thinkingDisplay: 'summarized' | 'omitted'
  maxRounds: number
  toolSearch: ToolSearchMode
  /** Tool results longer than this are spilled to a file and replaced by head + tail (L3). */
  spillChars: number
  contextEditing: boolean
  compaction: boolean
  /** Fold older turns into summaries the Bot writes. Unset: on for providers without server-side compaction (not Anthropic). Only the model's view changes. */
  ctxtree?: boolean
  codeMode: boolean
  subagentMaxConcurrent: number
  subagentMaxRounds: number
  /** How hard a Bot tries other routes before it gives up (global). */
  persistence: Persistence
  /** Wake the owning Bot when a background job's log has not grown for this many minutes. */
  jobStallMin: number
  /** "About you": owner facts shown to every Bot (<= PROFILE_MAX chars). Migrated from the old globalInstructions. */
  profile: string
}
export const PROFILE_MAX = 2000
export type AmbitionLevel = 'off' | 'normal' | 'high'
export const AMBITION_LEVELS: AmbitionLevel[] = ['off', 'normal', 'high']
/** Data of the `ambition.plan` widget: the Bot's plan for a task and how it was checked. */
export interface AmbitionPlanData {
  altitude: string; depth: string; range: string; verify: string
  verdict?: 'pass' | 'fail' | 'unverified'
  evidence?: string
  judge?: 'tests' | 'tool' | 'verifier' | 'owner'
  /** Why a pass shows as not verified. */
  reason?: string
}
export const AMBITION_JUDGE_LABEL = { tests: 'tests', tool: 'a tool run', verifier: 'a verifier worker', owner: 'you' } as const
export type Persistence = 'low' | 'normal' | 'high'
export const PERSISTENCE: Persistence[] = ['low', 'normal', 'high']
export type ToolSearchMode = 'auto' | 'native' | 'local' | 'off'
export const TOOL_SEARCH_MODES: ToolSearchMode[] = ['auto', 'native', 'local', 'off']
/** The knobs of Dev mode › Context. The first seven live in `Settings.context`; the last three stay in `Settings.loop`. */
export interface ContextSettings {
  /** Lines of a Bot's own memory shown at wake. */
  ownWakeLines: number
  /** Lines of the shared owner memory shown at wake. */
  sharedWakeLines: number
  /** Token budget for Bot files inlined into the prompt. */
  filesInlineTokens: number
  /** Anthropic context editing: clear old tool results once the prompt passes this many tokens. */
  clearTrigger: number
  /** ...keeping this many of the latest tool uses. */
  clearKeep: number
  /** ...clearing at least this many tokens each time. */
  clearAtLeast: number
  /** Past exchanges a heartbeat run remembers. */
  heartbeatExchanges: number
  /** Context table of contents: files, canvases, docs, skills, past chats and stored tool outputs become a one-line-each index the Bot opens on demand. */
  contextIndex: boolean
  /** Passages of the Bot's own files that match the owner's message are added to it, with citations. */
  retrieveExcerpts: boolean
}
/** What a turn actually uses: global settings with the Bot's overrides on top. */
export type ResolvedContext = ContextSettings & Pick<LoopSettings, 'toolSearch' | 'spillChars' | 'compaction'>
export type ContextOverride = Partial<ResolvedContext>
export const DEFAULT_CONTEXT: ContextSettings = { ownWakeLines: 96, sharedWakeLines: 24, filesInlineTokens: 20_000, clearTrigger: 120_000, clearKeep: 6, clearAtLeast: 20_000, heartbeatExchanges: 4, contextIndex: false, retrieveExcerpts: true }
/** Server-enforced [min, max] per field. */
export const CONTEXT_LIMITS: Record<Exclude<keyof ResolvedContext, 'toolSearch' | 'compaction' | 'contextIndex' | 'retrieveExcerpts'>, [number, number]> = {
  ownWakeLines: [8, 400], sharedWakeLines: [4, 200], filesInlineTokens: [0, 100_000],
  clearTrigger: [10_000, 1_000_000], clearKeep: [1, 50], clearAtLeast: [1_000, 200_000],
  spillChars: [100, 1_000_000], heartbeatExchanges: [0, 20],
}
export type ContextPresetId = 'lean' | 'balanced' | 'generous'
/** Balanced is exactly the built-in behaviour. */
export const CONTEXT_PRESETS: Record<ContextPresetId, ResolvedContext> = {
  lean: { ownWakeLines: 32, sharedWakeLines: 12, filesInlineTokens: 5000, toolSearch: 'auto', clearTrigger: 60_000, clearKeep: 3, clearAtLeast: 10_000, compaction: true, spillChars: 10_000, heartbeatExchanges: 2, contextIndex: false, retrieveExcerpts: false },
  balanced: { ...DEFAULT_CONTEXT, toolSearch: 'auto', compaction: true, spillChars: 25_000 },
  generous: { ownWakeLines: 200, sharedWakeLines: 64, filesInlineTokens: 50_000, toolSearch: 'auto', clearTrigger: 200_000, clearKeep: 12, clearAtLeast: 30_000, compaction: true, spillChars: 60_000, heartbeatExchanges: 8, contextIndex: false, retrieveExcerpts: true },
}
export const DEFAULT_LOOP: LoopSettings = {
  thinkingDisplay: 'summarized',
  maxRounds: 60,
  toolSearch: 'auto',
  spillChars: 25_000,
  contextEditing: true,
  compaction: true,
  codeMode: true,
  subagentMaxConcurrent: 4,
  subagentMaxRounds: 30,
  persistence: 'high',
  jobStallMin: 10,
  profile: '',
}
export type LedgerFeature = 'chat' | 'routines' | 'tasks' | 'heartbeat' | 'agents' | 'claude-code' | 'background'
/** The feature a usage `source` counts toward. */
export function featureOf(source: string): LedgerFeature {
  switch (source) {
    case 'user': case 'voice': case 'triage': case 'stt': case 'tts': case 'realtime': return 'chat' // voice, tts and realtime are historical ledger rows (archived voice feature); stt is Meetings transcription
    case 'codex': case 'cursor': return 'claude-code' // cursor: historical ledger rows (removed engine)
    case 'routine': return 'routines'
    case 'task': return 'tasks'
    case 'heartbeat': return 'heartbeat'
    case 'agent': case 'crew-floor': case 'crew-novelty': return 'agents'
    case 'claude-code': return 'claude-code'
    default: return 'background'
  }
}
/** The phone alerts switch. Stored under `settings.budget`: phones already in use read and patch it there. */
export interface PhoneAlerts {
  /** Also push alerts to the phone (notify plugin). */
  ntfy: boolean
}
export const DEFAULT_PHONE_ALERTS: PhoneAlerts = { ntfy: true }
/** The host's current IANA zone, read at call time. */
export const systemTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
/** The effective zone for a Settings.timezone value ('' follows the system). */
export const resolveTimezone = (tz: string | undefined): string => tz || systemTimezone()
/** The name shown for a server instance or machine: the owner's name, else the one the computer reports, else `fallback`. Blank counts as unset. */
export const nameOr = (...names: (string | undefined | null)[]): string => names.map((n) => n?.trim()).find((n) => !!n) ?? ''
/** `GET /api/instance`: what this server is, so every client can name it ("Commands on sliger-ubuntu") instead of saying "this Mac". */
export interface InstanceInfo { name: string; hostname: string; platform: Platform; /** Where other computers can reach this server (never loopback). Only told to the owner and linked servers. */ addresses?: string[]; /** The server's own IANA zone, which "Auto" follows. */ timezone: string; /** Where Code mode runs by default for a Bot that has not chosen: the server's sandbox on a Mac, else the Bot's computer. */ codeRunsOn: CodeRunsOn }

/** Memory Saver's inactivity choices in minutes (Chrome's timer list); 120 is the default. */
export const MEMORY_SAVER_MINUTES = [30, 60, 120, 240, 480, 720] as const
export const DEFAULT_SETTINGS: Settings = {
  model: DEFAULT_MODEL,
  agentBox: null,
  runOn: 'auto',
  loadBalancing: false,
  loadWeights: {},
  instanceName: '',
  reviewerModel: REVIEWER_MODEL,
  effort: 'medium',
  timezone: '',
  theme: 'orchid-dark',
  themeLight: 'orchid',
  themeDark: 'orchid-dark',
  customThemes: [],
  liquidGlass: true,
  glassOpacity: 80,
  contrast: 100,
  panelAnimation: 200,
  voiceStreaming: true,
  voiceLive: false,
  voiceDevice: 'auto',
  voiceIdleUnload: '10m',
  voiceLanguage: 'auto',
  talkListen: 'always',
  talkVoice: '',
  talkWpm: 160,
  talkSilenceMs: 700,
  talkWake: false,
  fontFamily: 'system',
  density: 'default',
  accent: 'default',
  radius: 'default',
  chatWidth: 'wide',
  htmlPreviewWidth: 'chat',
  language: 'system',
  timestampFormat: 'system',
  usageShows: 'used',
  screenReaderAnnouncements: 'status',
  screenReaderWindowTitle: false,
  separateFonts: false,
  promptFontSize: 15,
  codeFontSize: 13,
  promptFontFamily: '',
  codeFontFamily: '',
  terminalFontFamily: '',
  fontSmoothing: true,
  codeWordWrap: false,
  confirmDelete: true,
  confirmUnpin: false,
  confirmArchive: false,
  envBadge: 'pill',
  sharedPanelWidth: false,
  keepComposerContext: false,
  stageSide: 'right',
  keepAwake: true,
  updateChannel: 'stable',
  providerUpdateChecks: true,
  autoUpdateProviders: false,
  warnBeforeQuit: false,
  quitMode: 'hold',
  powerCheckSeconds: 60,
  powerProfile: 'balanced',
  pauseWhenLocked: true,
  pauseWhenLowPower: true,
  providerCheckMinutes: 5,
  searchEngine: 'google',
  searchTemplate: '',
  searchSuggestions: false,
  showFullUrls: false,
  showHomeButton: false,
  homepage: '',
  autoFloatPreview: false,
  agentPages: 'beside',
  showBookmarksBar: false,
  memorySaver: true,
  memorySaverMinutes: 120,
  browserZoom: 100,
  browserRecordingFps: 30,
  browserRecordingOverlays: false,
  browserDevice: 'fill',
  browserAppearance: 'system',
  browserArtifactsAfterDays: 30,
  messageBubbles: 'on',
  showBotToolCalls: false,
  showCodeToolCalls: true,
  codeTheme: '',
  toolCallFilter: 'all',
  sendShortcut: 'enter',
  followUpDefault: 'steer',
  subagentClick: 'tab',
  resizeImages: true,
  slashSkills: true,
  disabledSkills: [],
  openAtLastMessage: false,
  responseStreaming: 'paragraph',
  largePasteAttach: true,
  composerControls: 'simple',
  richComposer: false, // ponytail: off until QA has run the composer e2e on it; flip here
  secretPasteGuard: true,
  recentSwitcher: false,
  openLinksIn: 'tab',
  showBotNames: false,
  docDiffs: true,
  dashboardStyle: 'apple-hig',
  dashboardStylePrompt: '',
  trustedDomains: [],
  codeModelFavorites: [],
  codeModelHidden: [],
  codeCustomModels: [],
  codeLimitRecovery: 'resume',
  codeHandoffTokens: 16_000,
  codeDeleteOldTools: false,
  codeFallbackModel: '',
  codeAutoCompact: 0,
  codeIdleCompaction: 'never',
  codeSuggestPrompt: false,
  codeEffortDisplay: 'label',
  terminalFontSize: 12,
  terminalConfirmClose: true,
  terminalScreenReader: false,
  autoReview: { isEnabled: true, allowInstructions: [], blockInstructions: [] },
  approvalModes: DEFAULT_APPROVAL_MODES,
  autonomy: 'high',
  autonomyOverride: false,
  toolPolicy: {},
  capabilities: {},
  budget: DEFAULT_PHONE_ALERTS,
  halted: false,
  disabledPlugins: [],
  pluginCatalog: '',
  allowUnsignedPlugins: false,
  workflowsEnabled: false,
  keybindings: [],
  allowWebhooks: true,
  holdWebhooks: false,
  routineGateScripts: false,
  agentSchedules: false,
  loop: DEFAULT_LOOP,
  context: DEFAULT_CONTEXT,
  crew: DEFAULT_CREW_SETTINGS,
  activity: { enabled: true },
  assistant: DEFAULT_ASSISTANT,
  planFallback: true,
  planOnly: false,
  rerank: false,
  healthDigest: DEFAULT_HEALTH_DIGEST,
  telemetry: DEFAULT_TELEMETRY,
  usageSources: DEFAULT_USAGE_SOURCES,
  usageConfig: DEFAULT_USAGE_CONFIG,
  customProviders: [],
  modelOverrides: {},
  fallbackModel: '',
}

// ---- 1.1 Agents ----
export type AgentStatus = 'idle' | 'thinking' | 'working' | 'waiting'
export interface Agent {
  id: string
  /** Per-Bot agent box override; missing = Settings.agentBox. */
  agentBox?: string | null
  name: string
  emoji: string
  color: string
  instructions: string
  model: string
  /** Turn view only, never stored: this chat's thinking-effort pick (chatprefs plugin). Missing = Settings.effort. */
  effort?: Effort
  kind: 'bot'
  isMain: boolean
  status: AgentStatus
  /** Owner turns running now, oldest first (entry ids of their messages): Stop on one aborts just that turn. */
  answering?: string[]
  /** Set while every call of a running turn only waits on outside work (a coding session, a worker): the line to show ("Watching Fix login"). The Bot reads as watching, not working, and an owner message goes straight into the turn. Never stored across restarts. */
  watching?: string
  currentSessionId: string
  approvalModes?: Partial<Record<Surface, Mode>>
  proactivity?: Proactivity
  /** How hard the Bot aims on a task (ambition plugin). Missing = 'high'. */
  ambition?: AmbitionLevel
  /** Plan mode: the Bot explores read-only, asks, then submits a plan for approval. Cleared by Build or a new chat. */
  planMode?: boolean
  /** Where Code mode (the `execute` tool) runs this Bot's scripts: 'mac' = a sandboxed Deno on the owner's Mac (default, needs no Bot computer), 'box' = inside the Bot's computer (needs the Bot computers plugin). Missing = 'mac'. */
  codeRunsOn?: CodeRunsOn
  /** Where this Bot's host tools run when it names no machine: `cloud` (the server's own computer), `local` (where the owner is using Tabs). Missing = Settings.runOn. `agentBox` (a specific machine) beats it. */
  runOn?: RunOn | null
  /** Which coding engine this Bot's coding sessions run on. Missing = the global default (Settings > Coding). */
  codingEngine?: CodeEngineId
  /** The model this Bot's coding sessions use when the start names none: one the coding engine's own CLI lists. Missing = the engine's default (a chat `model` is only a fallback). */
  codingModel?: string
  /** Skip permissions: every turn source (owner, routine, heartbeat, task, Bot-to-Bot) auto-approves gated tools and browser camera/microphone/location prompts; only the hard floors and blocked surfaces still ask or refuse. Cleared by a new chat and on server start. */
  skipPermissions?: boolean
  /** This chat's permission step as an Autonomy level (`chatStepPatch`); overrides the global level for this chat only. Cleared by a new chat. */
  autonomy?: Autonomy
  /** Auto: a classifier allows, asks or denies each gated call on owner turns; floors always ask. Default for new Bots and new chats. */
  autoMode?: boolean
  /** `autoMode` as the Bot had it before a per-chat pick (Ask, Act, Skip) changed it; a new chat puts it back. */
  autoBase?: boolean
  /** The Bot's own lasting level, set from Bot settings (`lasting` patch): a new chat puts it back instead of clearing the per-chat `autonomy`. */
  autonomyBase?: Autonomy
  /** Tools the owner chose to always allow for this Bot ("Always allow" on an approval card). Never waives taint, destructive, danger-list, Ask, blocked or vault. */
  allowTools?: string[]
  lastHeartbeatAt?: number
  /** Enabled plugin ids (v3 P2). `core` is always on whether listed or not. Absent on pre-v3 Bots until migrated. */
  plugins?: string[]
  /** Plugin ids the owner turned off for this Bot, so a connection made later stays off. */
  pluginsOff?: string[]
  /** Enabled skill names (v3 K1). */
  skills?: string[]
  /** Last time the Bot did anything for the owner (a turn, a message): the rail's Recent / Bench split. */
  lastActiveAt?: number
  /** The Bot is archived: off the rail and out of the default switcher results; its routines are paused. */
  archived?: boolean
  /** The owner keeps this Bot to itself: no messages to other Bots, and it reads what they all share about the owner without changing it. */
  pauseBotMessages?: boolean
  /** "Hide from sidebar": still reachable through the switcher. */
  hidden?: boolean
  /** Owner chose "Mark as unread"; cleared when the chat is opened. */
  markedUnread?: boolean
  /** Dev mode › Context overrides for this Bot; missing field = the global setting. */
  context?: ContextOverride
  /** Per-Bot capability provider overrides; missing slot = the global setting. */
  capabilities?: Partial<Record<SlotId, string>>
  /** Look: blade pattern (the color is `color`). */
  blade?: BladePattern
  /** One-line role, <= 32 chars. */
  role?: string
  roleBy?: 'auto' | 'owner'
  /** Fingerprint of the inputs an auto role was made from (see roleFingerprint). */
  roleFrom?: string
  /** Corner glyph: undefined = auto-pick from capabilities, 'none' = off. */
  badge?: BadgeId | 'none'
  /** Bot avatar (never set on the main Bot, which uses the Tabs mark). */
  avatar?: AvatarSpec
  avatarBy?: 'auto' | 'owner'
  /** Fingerprint of the inputs an auto avatar was made from. */
  avatarFrom?: string
  createdAt: number
}
export interface Proactivity {
  /** decisionsGate (opt-in): an OpenAI Decisions check skips the full turn when nothing looks worth it; sends the heartbeat summary to OpenAI. */
  heartbeat: { enabled: boolean; everyMinutes: number; decisionsGate?: boolean }
  activeHours: { start: string; end: string } | null
  digestTime: string | null
}
/** Phone alerts wait inside these hours. `days` are the weekdays (0 Sunday) the window starts on. */
export interface QuietHours { on: boolean; start: string; end: string; days: number[] }
export const DEFAULT_QUIET_HOURS: QuietHours = { on: false, start: '22:00', end: '07:00', days: [0, 1, 2, 3, 4, 5, 6] }
export const DEFAULT_PROACTIVITY: Proactivity = {
  heartbeat: { enabled: false, everyMinutes: 120 },
  activeHours: { start: '09:00', end: '21:00' },
  digestTime: '08:30',
}
/** `mac` is the stored id of "the server's own sandbox" (kept so saved Bots still work); `box` is the Bot's computer. */
/** "Run work on": `auto` = the cloud computer unless the task needs the local one. */
export const RUN_ON = ['cloud', 'local'] as const
export type RunOn = (typeof RUN_ON)[number]
/** Load balancing: `prefer` doubles a computer's score, `less` halves it, `manual` keeps it out of automatic picks. */
export type LoadWeight = 'prefer' | 'normal' | 'less' | 'manual'
export const LOAD_WEIGHTS: readonly LoadWeight[] = ['prefer', 'normal', 'less', 'manual']
export const LOAD_WEIGHT_LABELS: Record<LoadWeight, string> = { prefer: 'Prefer', normal: 'Normal', less: 'Less often', manual: 'Manual only' }
export type RunOnSetting = 'auto' | RunOn
export const CODE_RUNS_ON = ['mac', 'box'] as const
export type CodeRunsOn = (typeof CODE_RUNS_ON)[number]
export const isRunOn = (v: unknown): v is RunOn => (RUN_ON as readonly unknown[]).includes(v)
export const isCodeRunsOn = (v: unknown): v is CodeRunsOn => (CODE_RUNS_ON as readonly unknown[]).includes(v)
/** Enum values that spell a plugin id. Server core asks these instead of comparing to the literal (the core-imports ratchet counts a literal as plugin knowledge). */
export const isLocalRun = (v: unknown): boolean => v === 'local' // a run placement (`RunOn`, `RunMode`) or a model provider
export const isMacWhere = (v: unknown): boolean => v === 'mac' // a turn's `whereOverride`: the owner's own computer
export const isCodeScope = (v: unknown): boolean => v === 'code' // a pairing scope
/** What a Bot that has not chosen gets: the macOS sandbox on a Mac server, the Bot's computer anywhere else. */
export const defaultCodeRunsOn = (serverPlatform: string): CodeRunsOn => (serverPlatform === 'darwin' ? 'mac' : 'box')
export const MIN_ROUTINE_INTERVAL_MIN = 15
export const UNATTENDED_APPROVAL_TTL_MS = 600_000
/** Attended (owner-turn) approval cards expire after this long too. 12 h: 22 of 180 cards expired unseen at 1 h. */
export const ATTENDED_APPROVAL_TTL_MS = 43_200_000
/** Env var names whose values are secrets: scrubbed from spawn envs and redacted from chat text. One definition for daemon, desktop and server. */
// AUTH(?!OR(?!IZ)) skips GIT_AUTHOR_* (a name/email) but keeps SSH_AUTH_SOCK and AUTHORIZATION.
export const SECRET_ENV_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH(?!OR(?!IZ))/i
export type AgentInput = Partial<
  Pick<Agent, 'name' | 'emoji' | 'color' | 'instructions' | 'model' | 'agentBox' | 'runOn' | 'approvalModes' | 'proactivity' | 'ambition' | 'planMode' | 'codeRunsOn' | 'skipPermissions' | 'autonomy' | 'autoMode' | 'allowTools' | 'plugins' | 'skills' | 'context' | 'capabilities' | 'hidden' | 'markedUnread' | 'archived' | 'pauseBotMessages' | 'blade' | 'role' | 'roleBy' | 'roleFrom' | 'avatar' | 'avatarBy' | 'avatarFrom'>
> & { /** With `autonomy`/`autoMode`: this is the Bot's own value (Bot settings), kept across New chat, Start fresh and restart; without it the pick is for this chat only. */ lasting?: boolean; /** 'auto' clears the override. */ badge?: Agent['badge'] | 'auto'; /** '' clears it (back to the global default). */ codingEngine?: CodeEngineId | ''; /** '' clears it (back to the engine's own default model). */ codingModel?: string }

// ---- Crews (rail folders: a group of Bots with a shared brief, files and one thread) ----
export const CREW_COLORS = ['blue', 'green', 'amber', 'red', 'violet', 'gray'] as const
export type CrewColor = (typeof CREW_COLORS)[number]
/** Entry kinds that never say how a turn went; the newest entry that is not one of these is the chat's outcome (server `lastFailed`, desktop avatar mood). */
export const OUTCOME_NOISE: ReadonlySet<string> = new Set(['notice', 'event_line', 'thinking', 'digest', 'plan', 'routine_event', 'document', 'artifact'])
export const MAX_CREW_INSTRUCTIONS = 8000
export interface Crew {
  id: string
  name: string
  color: CrewColor
  /** Rail folder open/closed (legacy: kept so the folder remembers it). */
  collapsed: boolean
  /** Every member Bot. A Bot can be in several crews and always keeps its own rail entry. */
  memberIds: string[]
  /** Shared brief: added to the context of every member, in the crew thread and in 1:1 chats. */
  instructions: string
  /** The crew thread's current session (transcript scope = the crew id). */
  threadSessionId: string
  createdAt: number
}
/** Rail order. `order` mixes Bot ids and crew ids. A crew is only a room: its member Bots keep their own rail entries. */
export interface CrewLayout {
  order: string[]
  pins: string[]
}
/** Live state of a crew room: who is working on a reply right now. */
export interface CrewFloor {
  crewId: string
  running: boolean
  /** Bot ids with a turn in progress. */
  thinking: string[]
  paused?: string
}
export type ExchangeStatus = 'delivered' | 'thinking' | 'replied' | 'passed' | 'failed' | 'muted' | 'blocked'
/** One Bot-to-Bot message (message_bot) or question (ask_bot), kept so both sides, the crew Activity tab and the audit trail can show it. */
export interface BotExchange {
  id: string
  kind: 'message' | 'ask'
  from: string
  /** A Bot id, or a crew id when `toCrew`. */
  to: string
  toCrew?: boolean
  text: string
  /** The sender asked for the reply to come back to its chat. */
  replyTo: boolean
  replyMode?: 'me' | 'chat'
  /** Chain length: 1 for a first message. */
  hop: number
  status: ExchangeStatus
  at: number
  repliedAt?: number
  /** The reply, once it came back (ask_bot: the answer). */
  replyText?: string
  /** Transcript entry ids of the cards on each side, so a card can find its exchange. */
  fromEntryId?: string
  toEntryId?: string
  /** The sender's chat (agent id or crew id). */
  fromChat: string
  /** The sender's thread when it asked (a Bot's `currentSessionId` then): a reply goes back to it, not to whichever thread is open by then. */
  fromSession?: string
  taint?: boolean
  note?: string
}
export interface CrewsState { crews: Crew[]; layout: CrewLayout }
export const EMPTY_LAYOUT: CrewLayout = { order: [], pins: [] }
const uniq = <T,>(l: T[]): T[] => [...new Set(l)]
/**
 * Make a stored layout consistent with what exists: drops unknown ids, appends anything new in creation order. The main Bot is the rail mark, never in the layout.
 * Pure and shared so the server and the rail agree.
 */
export function normalizeLayout(layout: CrewLayout, agents: Pick<Agent, 'id' | 'isMain'>[], crewIds: string[]): CrewLayout {
  const list = agents.filter((a) => !a.isMain).map((a) => a.id)
  const known = new Set(list)
  const okOrder = new Set([...list, ...crewIds])
  return {
    pins: uniq(layout.pins.filter((id) => known.has(id))),
    order: uniq([...layout.order.filter((id) => okOrder.has(id)), ...list, ...crewIds]),
  }
}

// ---- 1.7 Routines / Tasks / Memory / Library / Machines ----
export type TaskKind = 'subagent' | 'shell' | 'cli' | 'build'
export type TaskStatus = 'running' | 'done' | 'failed' | 'cancelled'
export interface Task {
  id: string
  agentId: string
  /** Chat the job was started from. */
  sessionId?: string
  kind: TaskKind
  title: string
  status: TaskStatus
  /** Workstream id for subagent tasks (the first task's own id; follow-ups carry the id of the task they continue). */
  worker?: string
  /** Model a subagent run uses ('<provider>:<id>'), shown where the worker is listed. */
  model?: string
  result?: string
  startedAt: number
  endedAt?: number
  /** OS pid, on this machine or inside the Bot's computer (`where`). */
  pid?: number
  /** Identity when there is no pid (subagent, coding session, tmux). */
  handle?: string
  logPath?: string
  cwd?: string
  exitCode?: number | null
  where?: 'host' | 'box'
  boxAgentId?: string
  /** The Bot that owns a worker started in a scope (a run's `rt:<id>`) that may not outlive it: where a late result is reported. */
  homeAgentId?: string
  /** Length of the Bot-to-Bot chain the starting turn belonged to; its finish wake carries it on. */
  chain?: number
  /** The call that started it waits for its result, so it is part of the turn and not background work. Gone once it is left running in the background. */
  foreground?: true
  /** Poll `pid` for exit. Off for in-process work and pids that are not on this machine. */
  watchPid?: boolean
  /** The owner of this task says how it ended in its own card: no "finished" or "failed" line of the generic task card (the start line stays). */
  quietEnd?: boolean
  logBytes?: number
  /** When the log last grew. */
  logAt?: number
  /** A stop was asked for and the Bot's computer has not confirmed it: the job may still be running, so `status` still says so. */
  stoppingAt?: number
  /** The last try to stop it got no confirmation. The server keeps trying. */
  stopFailedAt?: number
  /** Set while a stall notice is outstanding. Cleared when the log grows. */
  stalledAt?: number
  /** Set while the job is alive but waiting on the owner or between turns: not a stall. A normal touch clears it. */
  idleAt?: number
  /** Set while the job waits on the owner (a terminal prompt or an approval card): shown as "needs you". Cleared by a touch that is not waiting. */
  waitingAt?: number
  /** Newest commit the supervisor saw in `cwd` since the job started (`%h %s`). */
  commit?: string
  /** Failed because of a config error (no tools ran): the owner can tap Retry. Never retried automatically. */
  retryable?: boolean
  /** Set when the owner tapped Retry. */
  retriedAt?: number
  /** How Retry re-runs it: the original tool call, sent through the Bot's normal turn. `sources` = taint the first call carried. */
  retry?: { tool: string; input: Record<string, unknown>; sources?: string[] }
}
export type RoutineTrigger =
  | { kind: 'cron'; cron: string }
  | { kind: 'once'; at: number } // epoch ms, in the future at creation
  | { kind: 'webhook' } // the secret lives server-side
  | { kind: 'plugin'; pluginId: string; event: string; key?: string } // key narrows (e.g. a Gmail label)
export interface RoutineResult { at: number; outcome: 'reported' | 'quiet' | 'error' | 'rejected'; text?: string; /** Set when the error has a fix the UI can offer (see NEEDS_UNATTENDED_MODEL). */ code?: string }
/** Where a routine's run lands in a coding session: a new session each run, one session that keeps its conversation, or one session that forgets between runs. */
export type RoutineDestination = 'new' | 'continue' | 'fresh'
/** A routine that starts or feeds a coding session instead of prompting its Bot (scheduled tasks). */
export interface RoutineCode {
  repoId: string
  engine?: CodeEngineId
  model?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  destination: RoutineDestination
  /** The session to continue or reset. Empty until the first run for `continue` and `fresh`; the run fills it in. */
  sessionId?: string
  /** 'queue' (default) waits for the session's current turn; 'steer' goes into a running turn. */
  send: 'queue' | 'steer'
  /** `new` only: a run that changed nothing and answered NO_REPLY discards its own session, so quiet runs leave no thread behind. Default off. */
  settle?: boolean
}
export interface Routine {
  id: string
  /** Coding-session target (see RoutineCode). Absent = the Bot runs the prompt. */
  code?: RoutineCode
  /** Shell command run before each timed run; the run starts only if it exits 0 within 60 s. Needs the `routineGateScripts` setting. */
  gate?: string
  /** Who paused it, when that was not the owner or a Bot. 'halt': Stop all, so Resume can offer exactly those back (E29). 'errors': five errors in a row, so a good "Run now" switches it back on. Cleared by any owner pause/resume. */
  pausedBy?: 'halt' | 'errors'
  agentId: string
  name: string
  prompt: string
  /** Mirror of `trigger.cron` for cron routines, '' otherwise (old clients). */
  cron: string
  timezone: string
  /** `state !== 'active'` (old clients). */
  paused: boolean
  lastRunAt: number | null
  nextRunAt: number | null
  trigger: RoutineTrigger
  /** Watch: keep firing until the Bot reports done. */
  until: boolean
  state: 'active' | 'paused' | 'done'
  lastResult: RoutineResult | null
  /** "/hooks/<id>", never the secret. */
  webhookUrlHint?: string
  /** Why it cannot fire right now ("Needs Google", "Webhooks are off"). */
  needs?: string
  /** Plain reminder: the exact message the Bot sends at fire time, written when the routine was created. No model run. */
  reminder?: string
  /** The reminder text was written by the model during a tainted turn: delivered as plain text, never put into a prompt. */
  reminderUntrusted?: boolean
}
/** What a plugin can emit (manifest `triggers`). */
export interface TriggerDef {
  event: string
  label: string
  description: string
  keyLabel?: string
  /** A fixed set the owner picks the key from (never free text). */
  keyOptions?: { value: string; label: string }[]
}
export interface Memory {
  id: string
  agentId: string
  text: string
  createdAt: number
  pinned?: boolean
  invalidAt?: number
  supersededBy?: string
  /** Plugin whose untrusted content shaped this memory; purged on revocation (v3 P6). */
  source?: string
}
export type MemoryScope = 'bot' | 'owner'
/** One line of a Bot's OptMem log (plugin `memory`). `id` is `<agentId>:<index>`. */
export interface MemoryLine {
  id: string
  agentId: string
  index: number
  text: string
  createdAt: number
  source?: string
  /** 'owner' = the shared layer (about the owner, every Bot reads it); agentId is then 'owner'. */
  scope: MemoryScope
  /** Shared lines: the Bot that wrote it, or 'owner'. */
  by?: string
}
/** A live html page the agent builds and edits in small steps (canvas plugin). */
export interface Canvas {
  id: string
  agentId: string
  title: string
  version: number
  /** The body: html for a legacy canvas, TSX source when format is 'tsx'. */
  html: string
  /** Missing = 'html'. */
  format?: 'html' | 'tsx'
  createdAt: number
  updatedAt: number
  /** First untrusted source of the turn that last wrote it (v3 P6 purge). */
  source?: string
  /** Pinned for its Bot: listed first in the Library and in the viewer's Pinned card. Absent = not pinned. */
  pinned?: boolean
  /** Set by the API when a routine keeps it updated ("Keep this updated"). */
  refresh?: { routineId: string }
}
export interface CanvasVersion {
  id: string // `${canvasId}:${version}`
  agentId: string // = canvasId (the Coll agent_id column is reused so list/delByAgent work per canvas)
  canvasId: string
  version: number
  html: string
  format?: 'html' | 'tsx'
  title: string
  createdAt: number
  author: 'agent' | 'owner'
}
import type { LibraryCategory } from './library.js'
/** One row of the Library: whatever a plugin says it holds that the owner might want to open. */
export type LibraryKind = 'doc' | 'canvas' | 'file' | 'upload' | 'code' | 'google'
export interface LibraryItem {
  id: string
  pluginId: string
  agentId?: string
  kind: LibraryKind
  title: string
  mime?: string
  size?: number
  createdAt: number
  updatedAt: number
  author: 'bot' | 'owner'
  autoSaved?: boolean
  delivered?: boolean
  /** Pinned canvas: sorts first in its Bot's Library. */
  pinned?: boolean
  /** Search only: the line of the text that matched, when the title did not. */
  match?: string
  /** First bit of the text, for a row thumbnail. */
  preview?: string
  /** Opens in the side-panel viewer. */
  open?: { type: 'canvas' | 'doc' | 'file' | 'ui'; id: string; version?: number; fileKind?: string }
  /** Opens outside the app (https on the Google web apps only). */
  external?: { url: string; provider: 'google'; account?: string }
}
/** `counts` and `deleted` are over the Bot and search scope, ignoring the category chip; `deleted` is items whose Bot no longer exists, across all Bots. */
export interface LibraryPage { items: LibraryItem[]; total: number; counts?: Record<'all' | LibraryCategory, number>; deleted?: number }
export type UploadKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'image' | 'text' | 'other'
/** A composer attachment (id = attachments row id); never carries bytes. */
/** A page from a Browser tab, attached as untrusted web content: shown as a chip in the owner's bubble, handed to the model as a fenced data block. `chars`: length of the page text that can be read (absent = none attached). */
export interface WebPageRef { title: string; url: string; selection?: string; chars?: number; /** The element the owner pointed at (page data, bounded): identity only; its text and HTML preview are in the attachment. */ element?: { tag: string; role?: string; name?: string; selector?: string } }
/**
 * What one message puts in the model request itself. A provider refuses a request with more than 20 pictures unless each is small, and one over about 32 MB
 * (base64 adds a third). Anything past this is still sent: it is stored, named to the Bot, and opened with attachment_read.
 */
export const MESSAGE_IMAGES = 20, MESSAGE_IMAGE_BYTES = 20 * 1024 * 1024
/** Files one message can name; each costs the Bot a line. */
export const MESSAGE_FILES = 500
export interface AttachmentRef { id: string; name: string; kind: UploadKind; size: number; pages?: number; web?: WebPageRef }
/** A versioned text file attached to one Bot (files plugin). */
export interface BotFile {
  id: string
  agentId: string
  /** The file's own name (the last part of `path`). */
  name: string
  /** Where it sits in the Bot's files folder, e.g. `notes/plan.md`. Absent on rows written before folders (then = `name`). */
  path?: string
  kind: 'md' | 'txt' | 'csv' | 'json' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image' | 'other'
  /** `agentId` is a crew id (crew plugin) when 'crew'; absent = a Bot's file. 'section' is the pre-crew spelling, still read. */
  ownerKind?: 'crew' | 'section'
  version: number
  /** Text kinds: the file. Binary kinds (pdf, docx, xlsx, image): text extracted from the original. */
  text: string
  /** Binary kinds only: the original lives in the blob store. 'other' (zip, pptx, html, svg...) has no viewer and no extracted text. */
  mediaType?: string
  blobId?: string
  size?: number
  pages?: number
  sheets?: string[]
  createdAt: number
  updatedAt: number
  /** First untrusted source of the turn that last wrote it (v3 P6 purge). */
  source?: string
  /** Who made it. Rows from before this field are inferred (delivered = Bot, first version by the agent = Bot). */
  author?: 'bot' | 'owner'
  /** Saved by the Bot's end-of-turn heuristic rather than asked for. */
  autoSaved?: boolean
  /** Set when the Bot handed this file over with `deliver` (ms epoch of the last delivery). */
  delivered?: number
}
/** GET /api/files/tree: every file and every folder (empty ones too) of a Bot or section. */
export interface FileTree { /** Files the folder holds past the most a list can show. */ leftOut?: number; folders: string[]; files: Array<Omit<BotFile, 'text'> & { size: number; preview?: string }> }
/** A deleted file (or, with `pluginId`, another plugin's item such as a canvas) waiting in the Trash (30 days). */
export interface TrashItem { tid: string; id: string; path: string; name: string; kind: BotFile['kind'] | 'canvas'; size: number; deletedAt: number; expiresAt: number; /** Set for items another plugin keeps in this Trash (absent = a file). */ pluginId?: string }
/** One search hit; `n` is the [n] citation. */
export interface FileHit { n: number; id: string; path: string; line: number; text: string; shared: boolean }
export interface BotFileVersion {
  id: string // `${fileId}:${version}`
  agentId: string // = fileId (the Coll agent_id column is reused so list/delByAgent work per file)
  fileId: string
  version: number
  text: string
  name: string
  createdAt: number
  author: 'agent' | 'owner'
  /** Why the owner made it: 'manual' (an editing session) or 'restore'. */
  label?: string
}
export interface LibraryDocument {
  id: string
  title: string
  format: 'markdown' | 'html'
  content: string
  createdAt: number
  updatedAt: number
  /** Plugin whose untrusted content shaped this document; purged on revocation (v3 P6). */
  source?: string
}

export type PermissionLevel = 'ask' | 'always' | 'never'
/** The owner's pick for "Commands on <computer>" in Settings › Devices: a level, `match` (copy the other computer's), or `own` (whatever is set on that computer itself). */
export type CommandsSetting = PermissionLevel | 'match' | 'own'
export const COMMANDS_SETTINGS = ['ask', 'always', 'never', 'match', 'own'] as const
/** never < ask < always; effective permission = min(permission, ceiling). */
export const PERMISSION_ORDER: Record<PermissionLevel, number> = { never: 0, ask: 1, always: 2 }

export interface Machine {
  machineId: string
  label: string
  localRoot: string
  supervised: boolean
  lastSeen: number
  online?: boolean
  localToolPermission: PermissionLevel
  platform: Platform
  /** Its daemon dialled in over loopback: the computer that runs the server. */
  home?: boolean
  /** What its daemon advertised in hello; absent on an old daemon (treated as a Mac's). */
  capabilities?: Record<string, boolean>
  /** The owner allows secrets to be sent to it. Off after every pairing; `home` implies it. */
  secrets?: boolean
  /** What its daemon calls itself (its host name). `label` is the owner's name for it when one is set, else this. */
  hostLabel?: string
  /** Its own settings.json ceiling; the level the owner picks here never goes above it. Absent = none (or an old daemon). */
  localToolPermissionCeiling?: PermissionLevel
  /** The daemon process generation last announced in hello (see UcHelloRequest.bootId). */
  bootId?: string
  /** `caps` from its last hello (see UcHelloRequest.caps). */
  caps?: string[]
}

/** Who a request is: the owner token, or a paired device's token. `via` is set when the owner principal came from a paired device that holds the `owner` grant (its device id), so the audit trail can say which device acted. */
export type Principal = { kind: 'owner'; via?: string; /** The paired device's scope: it reaches only the paths that scope allows (auth.ts). */ scope?: PairScope } | { kind: 'device'; deviceId: string; /** The paired device's platform: a phone is 'ios'. */ platform?: Platform; scope?: PairScope }
export type DeviceKind = 'home' | 'computer' | 'phone'
/** What `GET /api/devices` returns; the home row comes from its machine only. */
export interface Device { id: string; label: string; platform: Platform; kind: DeviceKind; online: boolean; lastSeen: number; canRunAgents: boolean; revocable: boolean; expiresAt?: number
  /** Computers only: may tasks on it use saved secrets. Always true for home. */
  secrets?: boolean
  /** Computers only: "Commands on <name>". */
  commands?: DeviceCommands
  /** Computers only: this is where Bots run work by default (the server's own computer). */
  cloud?: true
  /** Computers only: where the owner is using Tabs now (or was last). */
  local?: true
  /** Paired devices: `owner` acts as the owner, `device` is limited. */
  grant?: PairGrant
  /** Paired devices: the area the token is limited to (e.g. `code`: another Tabs server driving coding sessions here). */
  scope?: PairScope
  /** The owner-grant device that minted the code this one redeemed, and its name; revoking that device revokes this one. */
  parentDeviceId?: string; addedBy?: string }
/** What `GET /api/devices` says about a computer's command permission. */
export interface DeviceCommands {
  /** The owner's pick, or the default. */
  setting: CommandsSetting
  /** What applies now, after matching and the computer's own ceiling. */
  level: PermissionLevel
  /** `match` follows this computer. Absent when there is none. */
  follows?: { id: string; name: string }
  /** The computer's own ceiling is lower than the pick. */
  capped?: boolean
}
/** What a pairing code grants, fixed when it is minted: `device` is the limited device token; `owner` makes the redeemed device act as the owner (still its own revocable, expiring token). */
export type PairGrant = 'device' | 'owner'
/** One server in a join link: where it is and its one-time pairing code. */
export interface JoinNode { name: string; url: string; code: string }
/** "Add a phone" on the desktop: the link for the QR, and which nodes made it in (or why not). */
export interface JoinBundle { link: string; expiresAt: number; included: Array<{ name: string; url: string }>; skipped: Array<{ name: string; reason: string }>; /** Every included server can be asked whether a phone paired. False: say nothing about whether one did. */ watched?: boolean }
/** Result of redeeming a join link here, one row per node. */
/** The local server as other computers see it. `on`: listening on the tailnet at `address`. `taken`: another program on this computer has that address. */
export interface LocalServing { state: 'no-tailscale' | 'no-address' | 'server-down' | 'off' | 'restart' | 'taken' | 'on'; ip?: string; address?: string; reachable?: boolean; /** The owner's computers on the same Tailscale account pair without a code. Absent: a server without the switch. */ autoPair?: boolean }
/** A one-time code for another computer's daemon (`tabs-daemon join`); `command` is ready to paste. */
export interface ComputerCode { address: string; code: string; expiresAt: number; command: string; /** boathouse://join link for the Tabs app on the other computer (click it, or paste it in Settings > Serving > Pair another computer). */ link: string }
/** A computer paired with the local server, as the Add a computer dialog watches for it to appear and connect. */
export interface LocalComputer { id: string; label: string; online: boolean }
export interface JoinResult { name: string; url: string; ok: boolean; /** With `ok`: they were paired already with no code, stay so, and this is why the code changed nothing. */ error?: string; /** Joined: its id in this computer's server list. */ backendId?: string; /** Joined: whether the owner let it run commands and use files on this computer. */ serves?: boolean }
/** `grant` defaults to `device`; `secrets` (default false) also lets the paired computer receive saved secrets. */
/** What a paired device's token may reach: `code` = coding sessions, their approvals and folder pickers only (plugins declare the paths). `runner` = an account that only runs coding sessions for this server: its daemon can connect, and the token opens nothing else. */
export type PairScope = 'code' | 'mesh' | 'chat' | 'files' | 'settings' | 'runner'
/** What each pairing scope reaches, as Settings > Serving words it. */
export const PAIR_SCOPE_LABELS: Record<PairScope, string> = { code: 'Coding sessions', mesh: 'Server link', chat: 'Bot chats', files: 'Files and library', settings: 'Settings', runner: 'Nothing, it only runs coding sessions' }
export interface PairStartRequest { url: string; grant?: PairGrant; secrets?: boolean; /** Limits the redeemed token to one area of the server. Absent = everything its grant allows. */ scope?: PairScope; /** Names of the computer the app hands this code to by itself: it ends with that one's access. */ to?: string[]; /** Names the device in Settings › Devices instead of the redeemer's own hostname. */ label?: string; /** The code may pair an iPhone. Only a code minted so can: the redeemer's own `platform` claim never grants phone powers. */ phone?: boolean }
export interface PairStartResponse { code: string; url: string; expiresAt: number; grant: PairGrant; secrets: boolean; /** Set when the code was minted from the `tabs` command line: it works only after the owner approves it in the app. */ pendingApproval?: boolean; /** Names that approval request (never the code). */ requestId?: string; /** Three digits shown in the app's approval dialog too; they are not part of the code. */ tag?: string }
/** The `via` of the principal behind the `tabs` command's own token: an owner who cannot approve cards, change trust settings, or mint a working pairing code. */
export const CLI_VIA = 'cli'
/** No grant field: what a code grants is decided at minting, never by the redeemer. */
export interface PairCompleteRequest { code: string; label: string; platform: Platform; machineId?: string }
export interface PairCompleteResponse { deviceId: string; deviceToken: string; expiresAt: number; grant: PairGrant; secrets: boolean; scope?: PairScope }
/** Server linking (docs/specs/pair-once-mesh.md). `serve` is the https Tailscale serve origin. */
export interface MeshAddress { kind: 'magicdns' | 'tailnet' | 'serve'; url: string }
export interface MeshComputer { id: string; kind: 'computer'; name: string; platform?: Platform; online: boolean; home: boolean }
export interface MeshServer { id: string; kind: 'server'; name: string; platform?: Platform; main: boolean; self: boolean; online: boolean; lastSeen?: number; port?: number; tailnetIp?: string; magicDns?: string
  /** Try order; never loopback. */
  addresses: MeshAddress[]; computers: MeshComputer[] }
/** `GET /api/mesh`: this server first, then every linked server. */
export interface MeshView { serverId: string; servers: MeshServer[] }
/** One server in `POST /api/mesh/join`: peers carry a token for the calling client, or an `error`; the self entry carries none. */
export type MeshJoinResult = MeshServer & { deviceId?: string; deviceToken?: string; expiresAt?: number; error?: string }
export interface MeshJoinResponse { serverId: string; servers: MeshJoinResult[] }
/** `POST /api/devices/me/refresh`: the old token keeps working for ~60 s. */
export interface DeviceRefreshResponse { deviceId: string; deviceToken: string; expiresAt: number }
export interface TailscaleStatus { installed: boolean; connected: boolean; selfDnsName?: string; serveUrl?: string; funnel: boolean }
/** Another of the owner's computers on the tailnet. `url`: where its Tabs answered; without one it is offline, or its Tabs is not open to other computers. */
export interface TailnetComputer { name: string; os: string; online: boolean; url?: string; /** Its address is already in this computer's server list. */ paired?: boolean; /** It pairs the owner's own computers without a code (its Serving switch is on). */ auto?: boolean; /** Which computer that one says it is. */ machineId?: string; /** The owner removed it here, or it removed this one: only a code pairs them again. */ removed?: boolean; /** Pairing by itself: `soon` (for a paired one: the other direction), or `closed` while this computer's own server is not open to it, `down` while that one does not answer, so nobody can say whether a paired one uses it. */ alone?: 'soon' | 'closed' | 'down'; /** Why it said no when this computer last asked by itself. */ said?: string; /** The paired server's id in this computer's list. */ backendId?: string; /** It is paired with this computer's server too, so each can use the other. */ both?: boolean; /** Not in this computer's list, but it can still use this one's server: its device id there. */ inside?: string; /** Every name that tells which computer it is: Tailscale address, DNS name, machine id. */ names?: string[]; /** In the list by its id, at another address than this one. */ moved?: boolean; /** Not in the list, but it has the same machine id as this other computer, which is, or as this computer itself (''): its Tabs data is a copy, or it claims to be that one. Only a press pairs it. */ twin?: string }
/** A paired computer offering its own server, so the pairing works both ways. `ask`: the owner answers in the app first. */
export interface PairBackOffer { id: string; url: string; code: string; name: string; machineId: string; ask: boolean }
/** What came of setting up the other direction. `asked`: a question waits on that computer. `waiting`: its app has not answered. `off`: this computer's server is not open to others. `old`: that Tabs is too old. `limited`: paired without full control. `same`: another computer with the same machine id uses this one already, and a server takes one per id. `ended`: it does not take this computer's sign-in any more. */
export type PairBack = 'both' | 'asked' | 'waiting' | 'off' | 'old' | 'limited' | 'same' | 'ended' | 'failed'
/** `GET`/`PUT /api/bind`. `hosts` is what is actually listening; `tailnetIp` is the saved or live tailnet address. `taken`: another program on this computer holds that address. `autoPair`: whether the owner's other computers pair with this server by themselves (`wait`: not until the owner was told). `cameIn`: those that did, by Tailscale's name (`gone`: its access has ended). `PUT` takes `{ host, told? }`; `told: true` only from a caller that just told the owner what opening it lets in. */
/** What Settings > About shows about the `tabs` launcher. */
export type UpdateChannel = 'stable' | 'nightly'
export const UPDATE_CHANNELS: readonly UpdateChannel[] = ['stable', 'nightly']
/** One coding CLI as Settings and the sidebar Update button see it. */
export interface ProviderUpdateRow {
  id: 'claude' | 'codex' | 'cursor' | 'grok' | 'antigravity'; name: string; installed: boolean; path?: string; version?: string; latest?: string; outdated: boolean
  /** Who owns the install (Homebrew, a node package manager, the CLI's own updater); `unknown` means Tabs cannot update it. */
  owner: 'brew' | 'npm' | 'pnpm' | 'bun' | 'volta' | 'self' | 'managed' | 'unknown'
  /** The command that updates it, shown and copyable. */
  updateCommand: string; manual: boolean; installCommand: string
  advisory: { level: 'ok' | 'limited' | 'unsupported' | 'incompatible'; message?: string }
  /** Models that need a newer CLI than this one. */
  updateRequired: { match: string; minCli: string }[]
}
export interface ProviderUpdateJob { kind: 'install' | 'update'; ids: string[]; current?: string; log: string[]; results: Record<string, { ok: boolean; error?: string }>; startedAt: number; done?: boolean }
export interface ProviderUpdateState { checks: boolean; auto: boolean; checkedAt: number; rows: ProviderUpdateRow[]; job?: ProviderUpdateJob }
/** The desktop app's own update, as the About page, the menu and the sidebar see it. */
export type DesktopUpdatePhase = 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'manual' | 'error'
export interface DesktopUpdateStatus {
  phase: DesktopUpdatePhase; version: string; channel: UpdateChannel; next?: string; percent?: number; checkedAt?: number; error?: string
  /** Why this copy cannot update itself: not a packaged build, no feed token, or the other track holds the newer build, or a Linux copy (updated from its source folder). */
  manual?: 'unpackaged' | 'no-token' | 'track' | 'linux'
  /** Linux: the command that gets the newer build. */
  how?: string
}
export interface CliCommandStatus { /** This build has the command inside it. */ available: boolean; /** The launcher runs on the system's Node, and none is on PATH. */ needsNode: boolean; installed: boolean; current: boolean; path: string; onPath: boolean; shadowedBy?: string; foreign?: boolean }
export interface BindStatus { hosts: string[]; tailnetIp?: string; restartRequired?: boolean; taken?: boolean; autoPair?: 'on' | 'off' | 'wait'; cameIn?: { name: string; gone?: true }[] }

/** IPv4 inside 100.64.0.0/10. A leading `::ffff:` (the socket form of a mapped address) counts. */
export function isTailnetIpv4(addr: string): boolean {
  let v = addr.trim().toLowerCase()
  if (v.startsWith('::ffff:')) v = v.slice(7)
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v)
  if (!m) return false
  const parts = m.slice(1)
  if (parts.some((p) => p.length > 1 && p.startsWith('0'))) return false
  const o = parts.map(Number)
  if (o.some((n) => n > 255)) return false
  return o[0] === 100 && o[1]! >= 64 && o[1]! <= 127
}

/** Plain IPv4 in 100.64.0.0/10. The only address the server will bind besides 127.0.0.1. */
export function isTailnetBindHost(host: string): boolean {
  return !host.includes(':') && isTailnetIpv4(host)
}

// ---- 1.5 Tool names ----
export const TOOL_NAMES = [
  'box_shell', 'box_read_file', 'box_view_image', 'box_write_file', 'box_edit_file', 'box_list_directory', 'job_status', 'job_stop',
  'host_shell', 'host_read_file', 'host_list_directory', 'host_write_file', 'host_edit_file',
  'host_session_start', 'host_session_send', 'host_session_read', 'host_session_stop',
  'web_search', 'web_fetch',
  'memory_note', 'memory_nap', 'memory_recall', 'memory_zoom', 'memory_forget', 'conversation_search',
  'routine_create', 'routine_update', 'routine_delete', 'routine_list', 'routine_report',
  'spawn_subagent', 'write_document',
  'task', 'todo_write', 'output_read', 'suggest', 'skill', 'skill_file', 'skill_propose',
] as const
export type ToolName = (typeof TOOL_NAMES)[number]
/** Tools that go through approval; tools absent here (and routine_list) run ungated. */
export const TOOL_SURFACES: Partial<Record<ToolName, Surface>> = {
  box_shell: 'box_shell',
  box_write_file: 'box_shell',
  box_edit_file: 'box_shell',
  job_stop: 'box_shell',
  host_shell: 'host_shell',
  host_read_file: 'host_read',
  host_list_directory: 'host_read',
  host_write_file: 'host_write',
  host_edit_file: 'host_write',
  host_session_start: 'host_shell',
  host_session_send: 'host_shell',
  host_session_read: 'host_read',
  host_session_stop: 'host_shell',
  routine_create: 'automation_write',
  routine_update: 'automation_write',
  routine_delete: 'automation_write',
  spawn_subagent: 'subagent',
  task: 'subagent',
}

// ---- 1.2 Transcript entries ----
/** `agent`: another Bot sent the message (message_bot): a colleague's request, never an owner instruction. */
export type Initiator = 'user' | 'routine' | 'task' | 'heartbeat' | 'agent'
/** An @mention the owner picked in the composer (a Bot or a crew). The text carries the `@name`; this is the stored chip. */
export interface MentionChip { type: 'mention'; id: string; name: string }
/** Where a Bot-to-Bot message came from. */
export interface BotFrom { agentId: string; name: string; /** Chain length so far (the first message is 1). */ hop: number; /** Ties the message, its reply and the sender's card together. */ exchangeId: string; /** The sender wants the reply back: 'me' as a message that wakes it, 'chat' as the replier's own bubble in the sender's chat. */ replyTo?: 'me' | 'chat'; /** Set when the main Bot routed the owner's own request here: the owner message (in the sender's chat) this one carries. */ delegated?: { messageId: string } }
export interface ImageInput { mediaType: string; dataBase64: string }
export type ToolStatus = 'pending_approval' | 'running' | 'done' | 'error' | 'denied' | 'cancelled'
/** Human-readable view of what an approval will do. Plain text only; the renderer must show it as text, never HTML/markdown. */
export interface Presentation {
  title: string
  summary?: string
  /** icon: a short name like 'mail','calendar','file','terminal','globe','key','user','bot','clock','task','plug'. */
  items?: { icon: string; primary: string; secondary?: string; meta?: string; href?: string; /** A Bot id: the renderer draws that Bot's avatar instead of the icon (when it knows the Bot). */ bot?: string }[]
  fields?: { label: string; value: string }[]
  warning?: string
}
/** 'skipped': the owner replied in chat while it was pending (steering); nothing ran. */
export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'auto_approved' | 'auto_blocked' | 'expired' | 'skipped' | 'stopped'
export type DecidedBy = 'user' | 'auto-review' | 'auto-mode' | 'mode' | 'stop-all' | 'system'
/** 'touchid' approvals need a proof from the enrolled Mac; a plain click never satisfies one. */
export type ApprovalStrength = 'normal' | 'touchid'
/** What the turn has used so far, stamped on its assistant text when that text is final (Dev-mode footer). usd is 0 when the model has no known price. */
export interface TurnStats {
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  usd: number
  priced: boolean
  /** Wall time since the turn started. */
  ms: number
  toolCalls: number
  /** What went into this turn (injected or opened). Metadata only; never prompt text. */
  manifest?: ManifestItem[]
  /** Which connection paid for the last model call in this turn. */
  billing?: BillingSource
  /** Why the API key paid (the "billed to API key" label). */
  payReason?: PayReason
}

/** One thing that went into a turn: injected into the prompt, or opened by the Bot. */
export interface ManifestItem {
  /** 'memory' | 'file' | 'canvas' | 'doc' | 'skill' | 'chat' | 'output' | 'index' | 'tool' | 'search' | ... (the plugin picks). */
  kind: string
  id: string
  label: string
  how: 'injected' | 'opened'
  /** Owning plugin id. */
  plugin?: string
}

export type WidgetState = 'active' | 'done' | 'failed'
/** `core.plan` widget data (submit_plan). */
export interface PlanWidgetData { title: string; summary: string; steps: string[]; files?: string[]; risks?: string[]; assumptions?: string[]; path?: string }
/** `core.questions` widget data (ask_owner with `questions`). Answer action `answer` takes input `{ answers: JSON.stringify(Record<id, { options?: string[]; other?: string }>) }`. */
export interface QuestionsWidgetData { title: string; questions: { id: string; header?: string; question: string; options: { id: string; label: string }[]; multi: boolean }[] }
export interface WidgetActionRequest { action: string; input?: Record<string, unknown> }
export interface WidgetActionResponse { entry: Entry }

export const REACTION_EMOJI = ['👍', '❤️', '😂', '✅', '👀', '🎉', '😮', '🙏', '👎', '❓'] as const
export type ReactionEmoji = (typeof REACTION_EMOJI)[number]
/** One per (emoji, by) on an entry. */
export interface Reaction { emoji: ReactionEmoji; by: 'owner' | 'bot'; at: number }
export interface ReactionRequest { emoji: ReactionEmoji; on: boolean }

/** Discriminated on `kind`. */
export type EntryBody =
  | { kind: 'user_message'; /** The owner took it back from the queue (Edit or Remove) before the model read it: not shown, never sent. */ withdrawn?: boolean; text: string; images?: ImageInput[]; attachments?: AttachmentRef[]; initiator: Initiator; mentions?: MentionChip[]; from?: BotFrom; /** Written by a Bot or plugin and sent on the owner's behalf (a brief), not typed by the owner: a safety check must not read it as the owner's own words. */ scripted?: boolean; /** Sent into a running turn; true until the model picks it up, or until the owner presses Send now (the bubble is a normal one from then on). */ steering?: boolean ; /** Waiting behind a running turn (sent with Alt+Enter, or the turn ended before a steer landed); true until the Bot takes this very message up, then absent or false. */ queued?: boolean ; /** The model met this waiting message (a turn took it up, or it landed in the running one). Kept on the entry, so it holds after the history is compacted or cut. */ read?: boolean ; /** The transcript's newest seq when the queue released it (a turn took it up, or the owner pressed Send now): the message sits after that entry, whatever updates it later. */ deliveredSeq?: number ; /** A Stop kept it in the chat but it was never sent to the Bot. */ unsent?: boolean ; reactions?: Reaction[]; /** entryId of the message this one answers or quotes. */ replyTo?: string }
  | { kind: 'assistant_text'; text: string; streaming: boolean; /** The owner pressed Stop while this reply was streaming: it ends here. */ stopped?: boolean; turn?: TurnStats; /** Small label on the bubble, e.g. "⏰ Reminder". */ tag?: string; /** Render as plain text (no Markdown, no auto-links): text that came from untrusted content. */ plain?: boolean; proactive?: { source: 'routine' | 'heartbeat' | 'task'; why: string }; held?: boolean ; reactions?: Reaction[]; replyTo?: string; /** A quick acknowledgement posted when the owner steers (steerack), before the model has read the message: not an answer to it. */ ack?: boolean; /** Thumbs on this reply. A down vote with a note is stored as a bot-scoped Correction memory. */ feedback?: { vote: 'up' | 'down'; note?: string } }
  /** Crew thread: a Bot that was picked and passed, or one whose drafted reply only agreed and was held back (shown as a reaction). */
  | { kind: 'thinking'; summary: string; streaming: boolean; /** How long the block streamed, once finished ("Thought for 12s"). */ ms?: number }
  | {
      kind: 'tool_call'
      toolUseId: string
      name: string
      surface?: Surface
      input: unknown
      status: ToolStatus
      output?: string
      outputTail?: string
      /** A small still of what the Bot saw (a `computer` call). Never a full screenshot. */
      thumb?: Thumb
      startedAt: number
      endedAt?: number
      /** Finished while the turn had read untrusted content. */
      tainted?: boolean
      /** Ran inside another call (the tool_use id of the ask_bot card this Bot's side session belongs to). */
      via?: string
      /** Set on task/spawn_subagent: the child transcript lives in session `sub:<taskId>`. */
      taskId?: string
      /** The call ran without a human approving it and can be reversed: `tool`/`plugin`/`input` are the inverse call (ids only, never secrets). */
      undo?: { label: string; expiresAt: number; done?: boolean; plugin: string; tool: string; input: Record<string, unknown> }
    }
  | {
      kind: 'approval'
      approvalId: string
      toolUseId: string
      surface: Surface
      title: string
      summary: string
      /** Plain-English what/why of the call (e.g. "List files in the repo to find the settings code"), shown above the raw command. */
      intent?: string
      detail: string
      presentation?: Presentation
      /** Earlier approved calls folded into this card (same run, same coalesce key); the card itself shows the current pending one. */
      history?: string[]
      status: ApprovalStatus
      decidedBy?: DecidedBy
      reason?: string
      /** Auto mode: the classifier's one-line reason for asking, shown on the card. */
      autoReason?: string
      expiresAt?: number
      unattended?: boolean
      /** sha256 hex of the exact action the card shows (tool, surface, Bot, chat, input); clients echo it when resolving. Absent only on pre-upgrade entries. */
      actionHash?: string
      /** The exact auto-review rule "Make rule" would add; set only on unattended cards. */
      rule?: string
      strength?: ApprovalStrength
      /** Challenge for a touchid approval (the proof is an HMAC of it with the Mac's enrolled key). */
      nonce?: string
      /** Vault: a use of secret `secret`, or (with `request`) the Bot asking the owner to save one. */
      vault?: { secret: string; request?: { kind: string; note: string; tools: string[]; sites: string[] } }
      /** A plugin-built, editable preview (renderer looks `type` up in the widget registry). Built from server data, never from model text. */
      review?: { type: string; data: unknown }
      /** Label of a "remember" button (e.g. "Always allow example.com"): resolves 'always' without changing the surface mode. */
      remember?: string
      /** The raw command or change (what `detail` is built from, without its `In <dir>` and `Steps:` lines). */
      command?: string
      /** The server cut `command` (or `detail`; head and tail kept). Structured on purpose: worker text must not be able to fake or hide it. */
      detailCut?: true
      /** A muted line under the title saying where the call comes from (e.g. the coding session's title). */
      context?: string
      /** A link on the card that opens a tab (`kind`/`ref` as the stage opens it) so the owner can see the thing the call belongs to. */
      open?: { label: string; kind: string; ref: string; title?: string }
      /** What "Allow for this chat" would remember (e.g. `Bash: git status*`); present only when that button may be offered. */
      chatScope?: string
      /** A muted info line from a plugin (e.g. which accounts the Bot is signed in to). Never changes whether the card is shown. */
      note?: string
      /** "Always allow" on this card grants the tool to the Bot (`Agent.allowTools`). */
      grant?: boolean
      /** The tool a `grant` card would allow. */
      toolName?: string
      /** Input fields the owner changed before approving. */
      edited?: string[]
      /** The Bot's own model recommendation (Claude Code approvals): shown as one muted line. */
      model?: { decision: 'allow' | 'ask'; reason: string; by: string }
      /** Answered on a plugin's own card (a Claude Code session card has Approve and Deny): the entry still counts as pending (unread, voice) but the chat draws no card for it. */
      folded?: boolean
    }
  | { kind: 'routine_event'; routineId: string; name: string; event: 'created' | 'fired' | 'paused' | 'resumed' | 'deleted' | 'reported' | 'done' }
  | { kind: 'routine_report'; routineId: string; name: string; text: string; done?: boolean; proactive?: { source: 'routine' | 'heartbeat' | 'task'; why: string }; held?: boolean }
  | { kind: 'task_event'; taskId: string; taskKind: TaskKind; title: string; event: 'started' | 'finished' | 'failed' | 'cancelled' | 'stalled'; result?: string }
  | { kind: 'document'; documentId: string; title: string }
  | { kind: 'artifact'; type: 'canvas' | 'doc' | 'file' | 'ui'; id: string; title: string; version?: number }
  | {
      kind: 'outbox'
      id: string
      pluginId: string
      summary: string
      dueAt: number
      status: 'held' | 'sent' | 'cancelled' | 'failed' | 'stale'
      error?: string
      /** The account it goes out from (email and its color name). */
      from?: { email: string; color: string; label?: string }
      to?: string[]
      cc?: string[]
      bcc?: string[]
      subject?: string
      /** First ~200 characters of the body as plain text. */
      preview?: string
      /** How long the hold was for this message (ms; 0 = sent at once, no hold). */
      holdMs?: number
      /** Link to the sent message (set once sent). */
      url?: string
      /** Read-back after sending: the sent message was fetched from that account's Sent mail and compared with what was approved. 'unread' = it could not be fetched. */
      verify?: { state: 'ok' | 'differs' | 'unread'; diffs?: string[] }
    }
  | {
      kind: 'widget'
      pluginId: string
      /** Namespaced: 'google.email', 'core.confirm'. */
      type: string
      /** JSON, <= 16 KB, validated by the owning plugin. */
      data: unknown
      /** Plain text for non-desktop surfaces (<= 600 chars). */
      fallback: string
      state: WidgetState
      note?: string
      toolUseId?: string
      /** Portable card the owning plugin's `cards[type]` built from data + state; kept current by the server, never shown to the model. */
      card?: CardModel
    }
  | { kind: 'error'; message: string; code?: string; /** A routine whose retry is "Run now" (code needs_unattended_model). */ routineId?: string }
  /** One centered chat line for something the agent just did. Never an assistant message. */
  | { kind: 'event_line'; text: string; /** Opens Settings or the side panel. Absent when nothing is left to open. */ open?: { kind: 'routine' | 'todo' | 'memory' | 'subagent' | 'code'; id?: string }; /** Collapsed sub-items shown when the user expands via chevron. */ items?: string[] }
  /** `fresh`: Start fresh marker. The Bot's model context begins after it; the history above stays visible. */
  | { kind: 'notice'; text: string; /** The text as a translatable message (display.ts Msg); clients show it in their language and fall back to `text`. */ msg?: import('./display.js').Msg; fresh?: true }
  | { kind: 'digest'; items: { entryId: string; source: string; why: string; preview: string }[] }
  /** `pause`: the owner asked to pause at the next step boundary ('next'), or the run is holding there ('held'). Absent: running as normal. */
  | { kind: 'plan'; todos: PlanItem[]; /** The owner pressed Stop while steps were open. */ stopped?: boolean; pause?: 'next' | 'held'; /** The owner asked the Bot to replan: `asking` while it works, `proposed` when `todos` is its proposal and `base` the plan to fall back to. */ replan?: { status: 'asking' | 'proposed'; base?: PlanItem[]; ask?: string } }
  | {
      kind: 'suggestion'
      suggestionId: string
      suggestionKind: SuggestionKind
      payload: SuggestionPayload
      /** One-line card title, built by code. */
      title: string
      reason: string
      status: SuggestionStatus
      /** Set after accept when the action could not fully complete, e.g. "needs connection". */
      note?: string
      proactive?: { source: 'routine' | 'heartbeat' | 'task'; why: string }
      held?: boolean
    }

export type EntryKind = EntryBody['kind']
/** `body.kind` is the entry kind. */
export interface Entry {
  seq: number
  updatedSeq: number
  entryId: string
  agentId: string
  sessionId: string
  authorAgentId?: string
  body: EntryBody
  createdAt: number
}

// ---- 1.3 HTTP API shapes ----
/** What the owner has open in the side panel when they send a message (a per-message note, never in the cached system prompt). */
export interface ViewingRef { kind: string; id: string; /** The version on the owner's screen, when it may be behind the Bot's latest. */ version?: number; /** Optional page-style context (a plugin treats both as untrusted data). */ url?: string; title?: string; /** Point-and-ask on a canvas: the element the owner pointed at (untrusted frame data: selector path, tag, human kind and name, role, text snippet). */ point?: PointedElement; /** Several elements sent at once, in the order of the message's lines (at most 10). */ points?: PointedElement[]; /** Ask-to-change on a file: the 1-based, inclusive line range the owner selected in `version`. */ lines?: { from: number; to: number } }
export interface PointedElement { sel: string; tag: string; kind: string; name?: string; role?: string; text?: string }
export interface SendPromptRequest { agentId: string; messageId: string; text: string; images?: ImageInput[]; /** ids from POST /api/attachments (any number) */ attachments?: string[]; viewing?: ViewingRef; mentions?: MentionChip[]; /** Wait for the turn to finish instead of going into it (the dev-mode Queue button). */ queue?: boolean; /** ⌘/Ctrl+Enter: send now. The message goes into the running turn and cuts the model step in flight. */ now?: boolean; /** "Send as new request": answer this alongside the running turn as a side turn, instead of going into it. Only the owner asking for it starts one. */ parallel?: boolean; /** entryId of the message being replied to. */ replyTo?: string; }
export interface SendPromptResponse { dispatched: true; mode: 'started' | 'queued' | 'steered' }
export interface InterruptRequest { agentId: string; /** Stop only the turn answering this message. */ messageId?: string }
export interface InterruptResponse { hadActiveRun: boolean }
export type ApprovalResolution = 'allow-once' | 'deny' | 'always' | 'always-chat'
/** `GET /api/agents/:id/chat-rules`: something the owner chose to always approve in this chat (`DELETE .../:ruleId` revokes it). In memory on the server. */
export interface ChatRule { id: string; botId: string; toolName: string; pattern?: string; /** The folder the rule holds in. */ folder?: string; label: string; createdAt: number }
/** `GET /api/approvals`: one approval still waiting on the owner. `inline`: safe to answer without opening the card. */
export interface PendingApproval { approvalId: string; agentId: string; botId: string; toolName: string; surface: Surface; title: string; summary: string; /** The card text (capped at 1000 characters each), so a client can show the action it approves. */ detail?: string; command?: string; /** The list cut summary, detail or command (or the card was cut): a client offers Deny only. */ detailCut?: true; /** Plain-English what/why, shown above the raw command. */ intent?: string; /** The page tab (relay id `t<webContentsId>`) the call acts on, when it acts on one. */ tabKey?: string; createdAt: number; href: string; inline: boolean; /** Echo this when resolving. */ actionHash: string; expiresAt?: number }
export interface ResolveApprovalRequest { resolution: ApprovalResolution; /** The `actionHash` of the card the owner saw: a stale or tampered card is refused (409). */ actionHash: string; proof?: string; /** Owner edits to the tool input; the plugin's `review.edit` validates them. */ edits?: Record<string, unknown> }
export interface TranscriptResponse { entries: Entry[] }

/** GET /api/agents/:id/context: how full the Bot's current session context is (breakdown = estimates). */
export interface ContextResponse {
  model: string
  window: number
  used: number
  cachedPct: number
  breakdown: { label: string; tokens: number }[]
  lastTurnAt: number | null
  /** Per-source estimates in request order (tools, system, messages), with how much of each the last request read from cache. */
  sources?: ContextSource[]
  /** Ids of sources that end an explicit cache breakpoint. */
  breakpoints?: string[]
  /** Estimated tokens of the whole next request. */
  estimated?: number
  /** Tokens left in the window: window - used. */
  free?: number
  /** The last request's real usage. */
  lastTurn?: { input: number; output: number; cacheRead: number; cacheWrite: number }
  /** Tools announced but not loaded (deferred), not counted above. */
  deferredTools?: number
  /** The latest compaction, with the sources from just before it. */
  compaction?: ContextCompaction
}
export type ContextKind = 'system' | 'tools' | 'memory' | 'files' | 'chat' | 'results' | 'summary'
export interface ContextCompaction {
  /** Turns folded by the last compaction. */
  turns: number
  /** Token estimate of what that compaction replaced. */
  before: number
  /** Token estimate of the summary that replaced it. */
  after: number
  /** Sources as they stood just before. */
  sources: ContextSource[]
}
/** Read-only view of one summary block (what ctx_expand would open). */
export interface ContextBlock {
  id: string
  summary: string
  range: string
  tokens: number
  /** Covered messages, capped. Empty when the block folds other blocks. */
  text: string
  children: { id: string; summary: string; tokens: number }[]
}
export interface ContextSource {
  id: string
  label: string
  group: 'system' | 'plugin' | 'memory' | 'files' | 'index' | 'tools' | 'conversation' | 'attachments' | 'message'
  kind: ContextKind
  tokens: number
  /** Tokens of this source inside the prefix the last request read from cache. */
  cachedTokens: number
  plugin?: string
  /** Set on summary tiles: the ctxtree block id. */
  blockId?: string
}
/** GET /api/agents/:id/ctxpanel: the panel's other data. */
export interface CtxPanelResponse {
  manifest: ManifestItem[]
  /** Latest assistant entry that carries a manifest. */
  hasRequest: boolean
  /** This chat's overrides of the Bot's context settings, and the values in effect. */
  scope: ContextOverride
  effective: ResolvedContext
}
/** GET /api/agents/:id/context/system: the system blocks the next owner turn sends, scrubbed. `cached`: the block carries a cache breakpoint. */
export interface SystemPromptResponse { blocks: { text: string; cached: boolean }[]; chars: number }
export interface ExactRequest {
  model: string
  /** The thinking effort the request carried. */
  effort?: Effort
  system: unknown[]
  tools: unknown[]
  messages: unknown[]
  /** Tool results cut for display. */
  truncated: number
  at: number
}
export type BoxState = 'running' | 'stopped' | 'absent' | 'unavailable'
export interface BoxResponse { state: BoxState; provider: string; label: string }
/** Resource use of a running Bot computer; fields are missing when the runtime cannot tell. */
export interface BoxStats { cpuPct?: number; memBytes?: number; memLimitBytes?: number; diskBytes?: number }
/** Settings > Computer: one Bot's computer. `GET /api/computer/boxes`. */
export interface BoxInfo extends BoxResponse { agentId: string; name: string; stats?: BoxStats; memoryGb: number; dock: boolean; snapshotAt?: number }
export interface BoxPrefs { memoryGb?: 1 | 2 | 4 | 8; dock?: boolean }
/** Settings > Health: Bot computer setup (container runtime + box image). `GET /api/setup/box`. */
export interface BoxRuntimeInfo { id: 'apple-container' | 'docker'; label: string; installed: boolean; running: boolean; flavor?: 'colima' | 'orbstack' | 'docker-desktop' }
export interface BoxImageInfo { state: 'idle' | 'building' | 'ready' | 'error'; tag: string; lines: string[]; step?: number; steps?: number; error?: string }
export interface SetupBoxStatus {
  /** Bot computers are on for at least one Bot. Off by default; the checklist then shows one "off" row instead of runtime and image rows. */
  enabled?: boolean
  runtimes: BoxRuntimeInfo[]
  /** The sandbox provider in use (`docker` or `apple-container`). */
  chosen: string
  /** A runtime is being started / installed right now. */
  starting: boolean
  startError?: string
  install: { how: 'brew' | 'download' | 'manual'; label: string; state: 'idle' | 'installing' | 'done' | 'error'; error?: string }
  image: BoxImageInfo
  arch: string
  macos?: number
}
/** A tiny JPEG kept on a tool_call entry (max 320 px wide, 40 KB). */
export interface Thumb { dataBase64: string; width: number; height: number }
/** Live view of a Bot's screen (the `computer` plugin). `asleep`: the box is stopped or the display is not up. `unavailable`: no display image. */
export type DisplayStatus = 'ready' | 'asleep' | 'unavailable'
export interface DisplayResponse { state: BoxState; display: DisplayStatus; width: number; height: number; imageHint?: string; control: boolean }
export interface UsageRow {
  day: string
  agentId: string
  source: Initiator | 'reviewer' | 'prewarm' | 'triage'
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  usd: number
  /** false = no price known for this model: usd is 0 and the UI shows "—". */
  priced?: boolean
  /** Which connection paid. Subscription rows are unpriced. */
  billing?: BillingSource
}
/** One line of a usage breakdown. `key` is a day, model id, payer, agent id, feature or chat id ('' = none). */
export interface UsageBreakdownRow { key: string; calls: number; inputTokens: number; outputTokens: number; usd: number; priced: boolean; /** Payer rows only: why the API key paid (see PayReason). */ reason?: PayReason }
export type UsageGroup = 'day' | 'model' | 'payer' | 'bot' | 'feature' | 'chat'
/** Payer keys: chatgpt_plan, claude_plan, claude_code, local, or '<provider>_key'. */
export interface UsageResponse {
  /** Per-call ledger totals, grouped. Absent on old servers. */
  breakdown?: Record<UsageGroup, UsageBreakdownRow[]>
  rows: UsageRow[]
  today: { total: number; perBot: Record<string, number> }
}
/** Usage page periods: today (hourly bars), the last 7 or 30 days, or this month so far. */
export const USAGE_RANGES = ['today', '7d', '30d', 'month', '90d'] as const
export type UsageRange = (typeof USAGE_RANGES)[number]
/** What a call was for, in the owner's words (server/src/plugins/usage/range.ts maps raw ledger `source` values to these). */
export const USAGE_FEATURES = ['chat', 'voice', 'routines', 'workers', 'code', 'memory', 'titles', 'checks', 'other'] as const
export type UsageFeature = (typeof USAGE_FEATURES)[number]
export interface UsageRangeBucket { key: string; usd: number; /** Spend per Bot id ('' = no Bot). */ byBot: Record<string, number>; /** Processed tokens (input + output + cache) in the bucket, and per Bot id. */ tokens: number; tokensByBot: Record<string, number> }
export interface UsageRangeResponse {
  range: UsageRange
  /** 'hour' buckets are `YYYY-MM-DDTHH`, 'day' buckets `YYYY-MM-DD`. Today is always hourly; a longer range is hourly only when asked (up to 30 days). */
  granularity: 'hour' | 'day'
  /** Local days (YYYY-MM-DD) of this period and of the one before it, inclusive. */
  from: string; to: string; prevFrom: string; prevTo: string
  total: number; prevTotal: number; calls: number; prevCalls: number
  /** Hours (`YYYY-MM-DDTHH`) for today, days otherwise; every bucket in the range is present. */
  buckets: UsageRangeBucket[]
  bots: { id: string; usd: number; calls: number; topModel?: string }[]
  models: { model: string; usd: number; calls: number; mainUsd: number; backgroundUsd: number; mainCalls: number; backgroundCalls: number }[]
  features: { key: UsageFeature; usd: number; calls: number }[]
  /** Who paid (payer keys as in UsageResponse); plan routes are `included`: calls count, usd is 0. */
  routes: { route: string; usd: number; calls: number; included: boolean }[]
  /** True when some paid call has no known price (its usd is 0). */
  unpriced: boolean
  /** Prompt-cache split: hitRate = cacheRead / (input + cacheRead); savedUsd = what the cache reads would have cost at the full input price, minus what they did (priced, non-plan calls only). */
  cache: { input: number; cacheRead: number; cacheWrite: number; hitRate: number; savedUsd: number }
  /** Priced spend split by what it paid for (input, output, cache reads, cache writes), from tokens x the model's price. */
  costByType: { input: number; output: number; cacheRead: number; cacheWrite: number }
  /** Spend, calls and tokens by service speed: 'standard' or the tier name ('fast'). */
  speed: { key: string; usd: number; calls: number; tokens: number }[]
}
/** One subscription window pooled in Limits. `percent` is used 0-100; `resetsAt` is epoch ms. */
/** Reset credits banked on a plan (Claude and Codex). `options` is present when the resets differ in what they refill; redeem one by its `creditId`. */
export interface UsageResetCredits { availableCount: number; nextExpiresAt?: number; nextCreditId?: string; options?: { creditId: string; label: string; description: string; availableCount: number; expiresAt?: number }[] }
export interface UsageLimitAccount {
  provider: 'claude' | 'codex' | 'cursor' | 'grok' | 'http'; account?: string; plan?: string; windows: PlanWindow[]; checkedAt: number
  /** True when the numbers come from parsing a CLI's text output, or an outside source, that has not been checked against the real thing. */
  unverified?: boolean
  /** Banked reset credits, when Settings > Usage allows reading them. */
  resetCredits?: UsageResetCredits
  /** Which outside source reported the account (Usage sources), and the id the source gave it. Missing for the local plan. */
  source?: { id: string; label: string; accountId: string }
  /** The engine account the windows belong to, `<engine>:<profile id>` (a Details card shows them for sessions on it). */
  profile?: string
  /** A source that could not be read keeps its last reading; this says why it is old. */
  stale?: string
}
export interface UsageLimitsResponse { accounts: UsageLimitAccount[]; /** Outside sources that failed with nothing to show. */ notices?: string[] }
export type UsageSourceKind = 'http' | 'cliproxy'
/** One outside quota source as the owner sees it. The bearer token or management key is sealed and never listed. */
export interface UsageSourceView { id: string; kind: UsageSourceKind; label: string; url: string; hasKey: boolean; /** `<engine>:<profile id>` the windows belong to. */ profile?: string; checkedAt?: number; accounts?: number; error?: string; unreadProviders?: string[] }
export interface UsageSourcesResponse { sources: UsageSourceView[] }
export type UsageResetOutcome = 'reset' | 'nothingToReset' | 'noCredit' | 'alreadyRedeemed'
export interface UsageResetResult { outcome: UsageResetOutcome; warning?: string }
/** What "Use reset" sends: a plan on this computer (provider), or a hub account (sourceId + accountId). */
export interface UsageResetRequest { provider: 'claude' | 'codex'; creditId?: string; sourceId?: string; accountId?: string }
export interface UsageLimitsResponse { accounts: UsageLimitAccount[] }
export interface AuditEvent { id: string; ts: number; kind: string; agentId?: string; data: Record<string, unknown> }
export interface CredentialRequest { machineId: string; label: string }
export interface CredentialResponse { credential: string }

// ---- Notices: what a plugin posts to a Bot's chat (`ctx.inbox.publish`); there is no Inbox page any more ----
export type InboxKind = 'approval' | 'question' | 'held' | 'result' | 'file' | 'info'
/** An inline button on a row. `input` is passed back to the publishing plugin's `inbox.act`. */
export interface InboxAction { id: string; label: string; style?: 'primary' | 'danger'; /** Home device only: a paired device's click is refused. */ ownerOnly?: boolean; input?: Record<string, string>; /** An https link the client opens outside the app instead of calling the action. Anything else is dropped on publish. */ url?: string; /** An in-app link (`connect:<app>[:<encoded account id>]`) the client follows instead of calling the action. Anything else is dropped on publish. */ navigate?: string }
/** One line of a notice's checklist: a plain sentence, an optional second line, and an optional in-app button (`navigate` as on InboxAction). */
export interface InboxRow { text: string; hint?: string; label?: string; navigate?: string }
export interface InboxItem {
  /** Stable per source thing, e.g. `approval:<approvalId>`, `widget:<entryId>`: publishing it again updates it. */
  id: string
  pluginId: string
  agentId: string
  crewId?: string
  kind: InboxKind
  title: string
  summary: string
  createdAt: number
  /** Still waiting on the owner. Retracted (removed) once it is not. */
  actionable: boolean
  /** Where the notice was posted: `chat/<agentId>?entry=<entryId>`. */
  href: string
  /** Inline actions that are safe without the full card. Absent: the row opens the card. */
  actions?: InboxAction[]
  /** Approval items: the card's action hash, checked server-side when an inline action runs. */
  actionHash?: string
  /** Publishing a different revision marks the row unread and moves it up; absent = upsert keeps read/position. */
  revision?: string
  /** A short checklist the desktop draws instead of `summary` (the morning health card). `summary` stays as the plain-text fallback. */
  items?: InboxRow[]
  /** A fix the client draws inline under the text (the background-model picker). `routineId` is the run its Try again repeats. */
  fix?: InboxFix
  /** Draw the notice as one muted status row (icon by tone, title, summary) with the full text behind a click, not as a card. */
  row?: InboxRowTone
}
export type InboxRowTone = 'bad' | 'ok' | 'wait'
export interface InboxFix { code: typeof NEEDS_UNATTENDED_MODEL; routineId?: string }
/** `carded`: the publisher already posted its own card for this item, so no notice card is added (retract still works). */
export type InboxPublish = Omit<InboxItem, 'createdAt'> & { createdAt?: number; carded?: boolean; /** State only: no card, and the Bot is not woken (another path already tells the owner). */ quiet?: boolean }

// ---- SSE channels (1.3) ----
/** Transient (never stored): the partial input JSON of a streaming tool call (a tool with `streamInput`) while the model writes it. `input` is the text so far; `done` ends it (the finished call follows as a normal entry). */
export interface ToolInputEvent { type: 'tool_input'; agentId: string; sessionId: string; toolUseId: string; name: string; input: string; done?: true }
/** One interrupted (or since handled) piece of orchestration the owner can pick back up after a crash, quit or sleep. */
export interface RecoveryItem {
  id: string
  kind: 'claude-code' | 'turn' | 'worker' | 'task' | 'routine'
  title: string
  agentId?: string
  agentName?: string
  chatId?: string
  /** e.g. branch · worktree */
  detail?: string
  interruptedAt: number
  status: 'interrupted' | 'running' | 'resumed' | 'dismissed' | 'finished'
}
/** One conversation a Bot has had. Every Bot has exactly one live chat (`main`); the rest are old threads, kept as read-only history. `id` is the session id its transcript entries carry. */
export interface ThreadInfo {
  /** The Bot's Main chat: its one live chat. Every other row is an old thread (read only). */
  main?: boolean
  id: string
  agentId: string
  title: string
  createdAt: number
  lastActivityAt: number
  /** working: the Bot is running a turn in it; queued: an owner message in it waits. Only the Main chat ever runs. */
  state: 'idle' | 'working' | 'queued'
  /** An approval card in it is waiting for the owner. */
  approval: boolean
  /** Plain-text excerpt (at most 140 chars) of the latest owner or Bot message; never tool output. '' before any. */
  lastMessage: string
  /** Free-text tags the owner set (threadTags.ts). */
  tags?: string[]
}
export interface SseChannelMap {
  entry: Entry
  agent: Agent
  task: Task
  routine: Routine
  machine: Machine
  canvas: { type: 'updated'; id: string; version: number; by?: 'agent' | 'owner' } | { type: 'deleted'; id: string } | { type: 'meta'; id: string }
  crews: CrewsState
  /** A crew mission changed (any field, event or spend): the whole view, replaces the client's copy. */
  missions: MissionView
  /** A durable workflow run changed (P82). */
  workflows: WorkflowRun
  /** Server-internal (never sent to clients): a notice or approval push went stale. */
  inbox: { type: 'remove'; id: string }
  /** A crew thread's floor: who is thinking, whether it is running, and why it paused. */
  crewfloor: CrewFloor
  /** A Bot-to-Bot message changed (created, delivered, thinking, replied). */
  exchange: BotExchange
  /** Transient (never stored): one line about what a working Bot is doing now; `line: null` = turn over. */
  activity: { agentId: string; line: string | null }
  /** Transient: a streaming tool call's input so far. */
  toolinput: ToolInputEvent
  /** A finished voice handoff: the short line the call should read out. Not a chat entry. */
  /** The crash-recovery list changed: refetch GET /api/recovery. */
  recovery: { changedAt: number }
  /** A Bot's chat list changed (its Main chat working/queued/approval, or the old-thread list): the whole list, replaces the client's. */
  threads: { agentId: string; threads: ThreadInfo[] }
  /** The whole Settings blob after any write (any client or endpoint); replaces polling. Same readers as GET /api/settings. */
  settings: Settings
  /** A coding session reached a state worth a notification (codeNote.ts): one per change, gated by Settings → Coding. */
  codenote: CodeNote
  /** A coding session's branch state changed (commits ahead/behind origin, changed files): the Details panel re-reads git. Transient. */
  codegit: { sessionId: string; branch: string; ahead: number; behind: number; dirty: number }
  /** Transient (never stored): a passing status line (noticeClass.ts) the desktop shows as a toast instead of a chat row. */
  notice: NoticeEvent
  /** Transient (never stored): an agent opened a tab beside the chat (stageOpen.ts). */
  stageopen: StageOpen
  /** A `tabs` command asked for a pairing code that stays inert until the owner approves it in the app. Names the request, never the code. */
  pairrequest: { requestId: string; tag: string; grant: PairGrant; label?: string; expiresAt: number }
  /** Transient: a Bot or coding session just opened or navigated a page in the app's browser; the window decides whether to show it (renderer lib/agentPages.ts). `site` is the host only. */
  agentpage: { agentId: string; /** Set when a coding session opened it, not the Bot's chat. */ sessionId?: string; /** The browser tab (`t<webContents id>`). */ tabId: string; site: string }
}
export type SseChannel = keyof SseChannelMap
export const SSE_CHANNELS: SseChannel[] = ['entry', 'agent', 'task', 'routine', 'machine', 'canvas', 'crews', 'missions', 'workflows', 'crewfloor', 'exchange', 'activity', 'toolinput', 'recovery', 'threads', 'settings', 'codenote', 'codegit', 'notice', 'pairrequest', 'stageopen', 'agentpage']
export const SSE_HEARTBEAT_MS = 15_000
/** Liveness event sent every heartbeat. A named event, not a comment: EventSource never surfaces comments, so clients could not tell a dead stream from a quiet one. */
export const SSE_PING = 'ping'
/** Sent once before a replay that hit the server's cap: rows after the client's `since` were dropped, so it must refetch its history instead of resuming. */
export const SSE_RESYNC = 'resync'
/** A client closes and reconnects a stream that has been silent this long (3 missed heartbeats; iOS uses the same 45 s). */
export const SSE_STALL_MS = SSE_HEARTBEAT_MS * 3

// ---- 2. Bridge frames ----
/** 'owner': a direct click on a widget. */
/** 'skip' = the Bot's Skip permissions waived the card (the owner's standing choice, not a tap on this request). */
export type AuthorizedBy = 'approval' | 'standing' | 'skip' | 'auto-review' | 'auto-mode' | 'owner'

export type RequestFrame =
  | { type: 'exec'; requestId: string; kind: 'shell'; command: string; cwd?: string; timeoutSec: number; authorizedBy: AuthorizedBy; /** Which shell to run it with; absent = the daemon's own. */ shell?: 'zsh' | 'sh' | 'bash' | 'powershell' }
  | { type: 'read'; requestId: string; path: string; authorizedBy: AuthorizedBy }
  | { type: 'ls'; requestId: string; path: string; authorizedBy: AuthorizedBy }
  | { type: 'upload'; requestId: string; path: string; contentBase64: string; authorizedBy: AuthorizedBy }
  /**
   * Chunked transfer (capability `CHUNKED_TRANSFER`). Shape: every chunk is an ordinary request that gets one terminal response, so it fits the
   * ack-on-next-poll / answer-through-/uc/submit model unchanged; the sender keeps one chunk in flight and the DAEMON is the source of truth for
   * how much it holds (`chunk_ack.nextOffset`), so a lost ack or a dropped link resumes from there, never from 0.
   * Each chunk carries <= `TRANSFER_CHUNK_BYTES` (1 MiB) of RAW bytes = <= 1,398,104 base64 chars, so every JSON frame stays under ~1.4 MB.
   * `upload_chunk`: bytes at `offset` of a `total`-byte file, appended to `<path>.partial-<transferId>`. `sha256` (of the WHOLE file) is required on the
   * last chunk; the daemon verifies size and hash, then renames into place and answers with the usual `file` result. Other chunks answer `chunk_ack`.
   */
  | { type: 'upload_chunk'; requestId: string; transferId: string; path: string; offset: number; total: number; contentBase64: string; sha256?: string; authorizedBy: AuthorizedBy }
  /** Ask how much of a chunked upload the daemon holds (`chunk_ack`; a finished transfer answers its stored `file` result). `abort` deletes the partial file. */
  | { type: 'transfer_status'; requestId: string; transferId: string; path: string; abort?: boolean; authorizedBy: AuthorizedBy }
  /** Read up to `length` (<= `TRANSFER_CHUNK_BYTES`) bytes at `offset`; answered with `file_chunk` carrying the file's total size and, at eof, the whole file's sha256. */
  | { type: 'read_chunk'; requestId: string; path: string; offset: number; length: number; authorizedBy: AuthorizedBy }
  /** Put back what an `upload` replaced (its `undoId`). Same permission as the write itself. */
  | { type: 'restore'; requestId: string; undoId: string; authorizedBy: AuthorizedBy }
  | { type: 'imsg'; requestId: string; op: ImsgOp; args: Record<string, unknown>; authorizedBy: AuthorizedBy }
  /** Read or act on the owner's Mac through agent-desktop (plugin `computer`), via the Boathouse Computer Use helper. The daemon builds the argv itself and re-validates every field. `bin`/`helper` (the pinned package's binaries) are only for dev direct mode when the helper bundle is not built; acts are `act-desktop`, reads `read-desktop`. */
  | { type: 'desktop'; requestId: string; op: DesktopOp; app?: string; session?: string; ref?: string; text?: string; keys?: string; bin?: string; helper?: string; authorizedBy: AuthorizedBy }
  /** Chrome login import (plugin `chromeimport`). The owner's click is the approval, so `authorizedBy` must be 'approval'. `profile` is a Chrome profile folder (`Default`, `Profile 1`). */
  /**
   * Ask the Tabs server that runs on this daemon's own computer for a one-time, code-scoped pairing code, so another server can link to it
   * (coding sessions are then owned by the server on the computer they run on). `authorizedBy` must be 'approval': the owner's click on the asking server.
   */
  | { type: 'link_offer'; requestId: string; authorizedBy: AuthorizedBy }
  | { type: 'chrome_origins'; requestId: string; profile?: string; /** Another Chromium browser (default chrome). */ browser?: string; authorizedBy: AuthorizedBy }
  | { type: 'chrome_cookies'; requestId: string; profile?: string; browser?: string; origins: string[]; authorizedBy: AuthorizedBy }
  /** Start a long-lived process on the daemon's computer (a coding session's `claude`). stdout/stderr stream back as `client` frames; `control` `started` carries the pid, `exit` ends it. `command` is absolute, or a bare name the daemon looks up (`lookup`: login-shell PATH, ~/.local/bin, Homebrew). The env is the caller's whole child env (the daemon adds nothing but PATH if it is missing). Gated like `exec` (run-command). Flow control: the daemon pauses the child's output once `SPAWN_WINDOW` bytes are unacknowledged (`spawn_ctl` `ack`). */
  | { type: 'spawn'; requestId: string; command: string; args: string[]; cwd: string; env?: Record<string, string>; lookup?: boolean; pty?: { cols: number; rows: number }; authorizedBy: AuthorizedBy; /** The server can re-attach to this process after it restarts: stdout chunks carry `off`, and the daemon keeps them until the server `commit`s them. */ replay?: true }
  /** Act on a running `spawn` (its requestId is `spawnId`). Needs no new permission: the spawn was already allowed. `stdin`: `data` is utf8 text; the daemon answers with a `control` `drain` when it is written. */
  | { type: 'spawn_ctl'; requestId: string; spawnId: string; op: 'stdin' | 'eof' | 'ack' | 'resize' | 'kill' | 'attach' | 'commit'; data?: string; bytes?: number; /** `attach`: resend stdout from this byte offset and treat it as acked up to here. `commit`: everything before this offset is durable on the server; the daemon may forget it. */ off?: number; cols?: number; rows?: number; signal?: 'SIGINT' | 'SIGTERM' | 'SIGKILL' }
  | { type: 'cancel'; requestId: string }

/** Unacknowledged child output the daemon holds before it pauses the process (bytes). */
export const SPAWN_WINDOW = 1024 * 1024
/** A `replay` spawn keeps this much uncommitted output (and, with no server in contact, this much unacknowledged output) before the daemon pauses the process: it then waits, alive, for the server to come back. */
export const SPAWN_RETAIN = 64 * 1024 * 1024
/** Refusal reason for an `attach` to a spawn this daemon does not have (it ended, or was stopped). */
export const SPAWN_UNKNOWN = 'That process is not running on this computer any more'
/** Refusal reason for an `attach` whose start offset is older than what the daemon still holds. */
export const SPAWN_GAP = 'The output this session needs is no longer held on this computer'
/** Raw bytes per chunked-transfer frame (base64 makes that <= 1,398,104 chars, so a JSON frame stays under ~1.4 MB). */
export const TRANSFER_CHUNK_BYTES = 1024 * 1024
/** hello `caps` entry: the daemon understands upload_chunk / transfer_status / read_chunk. */
export const CHUNKED_TRANSFER = 'chunked-transfer-v1'

export interface DirEntry { name: string; type: string; size: number }

export type ResponseFrame =
  | { type: 'client'; requestId: string; stream: 'stdout' | 'stderr'; chunk: string; /** A `replay` spawn's stdout: the byte offset (utf8) of `chunk` in the process's whole stdout. */ off?: number }
  /** `drain`: a spawn's stdin write (`bytes`) reached the process (non-terminal). `started` carries the pid and resolved command for a spawn. */
  | { type: 'control'; requestId: string; event: 'started' | 'exit' | 'drain' | 'attached'; exitCode?: number | null; signal?: string | null; pid?: number; command?: string; bytes?: number }
  /** `undoId`: the prior state of an overwritten file was saved (restore frame). `note`: a plain line for the owner ("no undo: file too large"). */
  | { type: 'file'; requestId: string; path: string; contentBase64?: string; entries?: DirEntry[]; undoId?: string; note?: string }
  | { type: 'file_error'; requestId: string; message: string }
  /** `upload_chunk`/`transfer_status` answer: the daemon holds the file's first `nextOffset` bytes. A value other than offset+length means "continue from here". */
  | { type: 'chunk_ack'; requestId: string; transferId: string; nextOffset: number }
  /** `read_chunk` answer: `contentBase64` is bytes [offset, offset+n) of a `total`-byte file; `eof` and the whole-file `sha256` come with the last one. */
  | { type: 'file_chunk'; requestId: string; path: string; offset: number; total: number; eof: boolean; contentBase64: string; sha256?: string }
  /** `link_offer` answer: the pairing code, the port of that computer's own server and this computer's addresses (the asker picks the ones it may use). */
  | { type: 'link'; requestId: string; port: number; addrs: string[]; code: string }
  | { type: 'refused'; requestId: string; reason: string }
  | { type: 'imsg'; requestId: string; ok: true; data: unknown }
  | { type: 'imsg'; requestId: string; ok: false; code: ImsgError; message: string }
  /** The CLI's stdout (one JSON envelope, which may hold a screenshot) and exit code; `ok: false` = it never produced output (timeout, cancelled, would not start). */
  | { type: 'desktop'; requestId: string; ok: true; exitCode: number | null; stdout: string; helper?: DesktopHelperInfo }
  | { type: 'desktop'; requestId: string; ok: false; message: string; helper?: DesktopHelperInfo }
  /** Carries cookie VALUES when `cookies` is set: never log, audit or store it. */
  | { type: 'chrome'; requestId: string; profiles?: ChromeProfile[]; origins?: ChromeOrigin[]; cookies?: ChromeCookie[]; skipped?: Record<string, number> }

// ---- Chrome import (plugin `chromeimport`; daemon `chrome.ts` is the only code that touches Chrome's cookie db and the Keychain) ----
export interface ChromeProfile { dir: string; name: string }
/** One site (eTLD+1) Chrome has cookies for. No names, no values. `hosts` are the cookie hosts the import would copy (at most 20). */
export interface ChromeOrigin { site: string; cookies: number; /** ms since epoch; 0 = unknown. */ lastUsed: number; hosts: string[] }
export interface ChromeCookie { host: string; name: string; value: string; path: string; secure: boolean; httpOnly: boolean; sameSite: 'Strict' | 'Lax' | 'None' | 'unspecified'; /** unix seconds; absent = session */ expires?: number }

/** One site the owner imported into a Bot's browser. Site and counts only, never a cookie. `revoking`: removal waits for the Bot's browser to start. `missing`: the Bot's browser no longer has them (computer reset, or the site logged it out). `expired`: the grant lapsed and its cookies were removed; re-import renews it. */
export interface ChromeGrant { id: string; agentId: string; site: string; importedAt: number; cookieCount: number; status: 'active' | 'revoking' | 'missing' | 'expired'; machine: string; /** When the grant lapses and its cookies are removed; absent only on rows not yet migrated. */ expiresAt?: number; /** How the session got into the Bot's browser. Absent on old rows = 'chrome'. */ source?: 'chrome' | 'box-signin' | 'web-tab' | 'copied' }
/** One row of the Settings Logins list: a grant with its Bot's name. Never any cookie value. */
export interface ChromeLogin { id: string; agentId: string; agentName: string; site: string; source: 'chrome' | 'box-signin' | 'web-tab' | 'copied'; status: ChromeGrant['status']; importedAt: number; expiresAt?: number; cookieCount: number }
/** One live share of a site's login from a Browser tab ("Shared with <Bot>"): who and since when, never a value. */
export interface ChromeWebShare { id: string; agentId: string; agentName: string; site: string; importedAt: number; expiresAt?: number }
/** One site a Bot may use the owner's login on (Details > Logins). `idle`/'always': the owner said Always but nothing is shared right now. Never a value. */
export interface BotLogin { site: string; source: 'chrome' | 'box-signin' | 'web-tab' | 'copied' | 'always'; status: ChromeGrant['status'] | 'idle'; importedAt?: number; expiresAt?: number; always: boolean }
/** One site the owner could copy to a Bot (Settings > Browser > Logins for Bots), from the owner's Chrome import on this computer. Names and counts only. */
export interface LoginCandidate { site: string; cookies: number; passwords: number; sensitive: boolean }
/** The owner's request to copy logins to Bots. Main reads the values; the renderer only ever names sites and Bots. */
export interface CopyLoginsRequest { agentIds: string[] | 'all'; sites: string[]; passwords: boolean; /** Sensitive sites the owner typed the name of. */ confirmed: string[] }
export interface CopyLoginsResult { ok: boolean; error?: string; copied: { agentId: string; site: string; cookies: number; passwords: number }[] }
/** One copied login on the server (Settings > Browser > Logins for Bots). Never a value. */
export interface CopiedLogin { agentId: string; agentName: string; site: string; copiedAt: number; expiresAt?: number; expired: boolean; cookies: number; passwords: number; status: ChromeGrant['status'] }
/** The owner's own Chrome import into the Browser tab (desktop main only; no Bot, server or model involved). Passwords never appear in any of these types. */
export interface OwnerProfile { dir: string; name: string; email?: string }
/** A browser the owner can import from; only cookies come from the Firefox and Safari engines. */
export interface OwnerSource { id: BrowserSourceId; name: string; engine: BrowserSource['engine'] }
export interface OwnerLoginInfo { id: string; site: string; host: string; username: string }
export interface OwnerSite { kind: 'bookmark' | 'visited'; title: string; url: string; /** ms since epoch; 0 = unknown */ at: number; /** Visit count (history rows). */ visits?: number; /** A bookmark Chrome shows on its bookmarks bar (a direct child of the bar, not of a folder): the Open box's favorites. */ bar?: boolean; /** Where Chrome kept a bookmark that sits in a folder: "bar/Dev/Tools" or "other/News" (the one-time copy into the owner's own bookmarks). */ path?: string }
/** What the address bar gets for typed text: at most a few rows, and the completed text for inline completion (absent = nothing to complete). */
export interface OwnerSuggest { rows: OwnerSite[]; inline?: string }
/** One of the owner's own bookmarks (plugin bookmarks; owner-only routes). `parent` is 'bar', 'other' or a folder's id. */
export interface Bookmark { id: string; kind: 'url' | 'folder'; parent: string; title: string; url?: string; /** Order inside the parent. */ pos: number; at: number; /** Brought in from another browser: "Remove imported data" takes it out. */ imported?: boolean }
export interface OwnerCounts { cookies: number; sites: number; passwords: number; bookmarks: number; history: number }
export interface OwnerWant { cookies: boolean; passwords: boolean; bookmarks: boolean; history: boolean }
/** What a profile holds, counted without opening anything locked. A missing part could not be read. */
export type OwnerPeek = Partial<Record<keyof OwnerWant, number>>
export type OwnerRunResult =
  | { ok: true; counts: OwnerCounts; skipped: number; /** Of `skipped`: locked in a way Tabs cannot open. */ unsupported?: number; /** Asked for but not read; what was there before is kept. */ failed?: (keyof OwnerWant)[]; /** The browser's default search engine, when it is one Tabs has. */ searchEngine?: SearchEngineId; note?: string }
  | { ok: false; error: string; cancelled?: boolean }
export type ChromeExpiry = '1d' | '7d' | '30d' | 'cookies'
export interface ChromeImportResult { imported: Record<string, number>; skipped: Record<string, number>; /** The Bot's screen actions were set to ask first. */ asking: boolean }

// ---- iMessage (plugin `imessage`; daemon `imsg.ts` is the only code that touches chat.db or osascript) ----
export type DesktopOp = 'status' | 'snapshot' | 'screenshot' | 'click' | 'type' | 'press' | 'launch' | 'close-app'
/** What the daemon knows about who ran a desktop frame: the helper (last ping) or dev direct mode (no helper, TCC falls on the parent). */
export interface DesktopHelperInfo { mode: 'helper' | 'direct'; version?: string; accessibility?: boolean; screen?: boolean }
export type ImsgOp = 'status' | 'threads' | 'messages' | 'search' | 'contacts' | 'send'
export type ImsgError = 'not_macos' | 'no_full_disk_access' | 'no_automation' | 'no_contacts_access' | 'not_found' | 'send_failed' | 'bad_args'
/** `status` op result. `hostApp` is the app the owner grants the permissions to (the daemon's responsible parent). */
export interface ImsgStatus { fullDiskAccess: boolean; automation: boolean | 'unknown'; contacts: boolean; hostApp: string }
export interface ImsgThread { id: string; title: string; handles: string[]; isGroup: boolean; lastAt: number; unread: number; last: string }
export interface ImsgMsg { id: number; thread: string; fromMe: boolean; sender: string; at: number; text: string; attachments: number }
export interface ImsgPerson { name: string; handles: string[] }
/** Owner-managed list of people the Bot may text. `withoutAsking` removes the approval prompt, never the 90 s hold. */
export interface ImsgRecipient { id: string; handle: string; label: string; withoutAsking: boolean; addedAt: number }
export const IMSG_PANES = ['files', 'automation', 'contacts'] as const
export type ImsgPane = (typeof IMSG_PANES)[number]

export interface UcCapabilities { shell: true; read: true; ls: true; upload: true; download: true; /** Reads Chrome logins (macOS); absent on an older daemon. */ chrome?: true; /** iMessage access (macOS). */ imsg?: true; /** Native screen control helper (macOS). */ desktop?: true; /** Long-lived process streams (`spawn` frames): coding sessions can run here. Absent on an older daemon. */ spawn?: true; /** A Tabs app is open on this computer (the daemon was started by the app, not by a service). */ app?: true }
export interface UcHelloRequest {
  label: string
  localRoot: string
  supervised: boolean
  localToolPermission: PermissionLevel
  /** Its own ceiling (settings.json), reported so the owner sees when a chosen level is capped. */
  localToolPermissionCeiling?: PermissionLevel
  capabilities: UcCapabilities
  /** The daemon's `process.platform`; an old daemon without it is a Mac. */
  platform?: Platform
  /** A fresh id per daemon process start. A change means every request the old process held (a running spawn, a half-run exec) is gone or must be reconciled. Absent on an older daemon. */
  bootId?: string
  /** requestIds of the `spawn` processes this daemon still has running: the server kills any it no longer wants and fails any it thought were live but are missing. Absent on an older daemon. */
  liveSpawns?: string[]
  /** requestIds of `spawn` processes this daemon stopped at boot because a previous daemon process left them running (it died without cleanup). The server fails their waiters at once. Absent on an older daemon. */
  reapedSpawns?: string[]
  /** Protocol features this daemon speaks beyond `capabilities` (e.g. `CHUNKED_TRANSFER`). Absent on an older daemon. */
  caps?: string[]
}
/** What a computer's daemon reports about its own load with each poll (host pressure, remote-devices-23). `agents` are its running coding processes, by the pid its `started` frame gave. */
export interface HostLoad { memFreePct: number; diskFreeGb: number; cpuLoad: number; cores: number; agents?: { pid: number; rssMb: number; cpu: number }[] }
export interface UcPollRequest { ackIds: string[]; limit: number; load?: HostLoad }
export interface UcPollResponse { requests: { id: string; frame: RequestFrame; enqueuedAtMs: number }[] }
export interface UcSubmitRequest {
  frames: ResponseFrame[]
  /** Daemon-run id plus the sequence number of `frames[0]` (frames are contiguous). A batch resent after a timeout may already have landed: the server skips frames below its high-water mark for that stream. Old daemons omit both. */
  stream?: string
  seq?: number
}
/** SSE `event:` names on GET /uc/watch, with their data payloads. */
export type UcWatchEvent =
  | { type: 'connected'; serverTime: number }
  | { type: 'notify'; pendingCount: number }
  | { type: 'heartbeat'; pendingCount: number; permission?: PermissionLevel | null }
  /** The level the owner chose for this computer, sent when it connects and when it changes; null = use your own setting. The daemon's own ceiling still caps it. */
  | { type: 'config'; permission: PermissionLevel | null; /** The owner's name for this computer, for the daemon's refusals. */ name?: string }
/** A machine's trouble, as the sidebar notice and the Details row show it (GET /api/health/pressure). */
export type PressureKind = 'memory' | 'disk' | 'cpu' | 'io'
export interface PressureIssue { kind: PressureKind; level: 'warn' | 'critical'; label: string }
export interface HeavyAgent { sessionId: string; title: string; pid: number; rssMb: number; cpu: number; /** Another computer's agent: it is stopped through that computer's daemon. */ machineId?: string }
export interface MachinePressure { machineId: string; label: string; local: boolean; issues: PressureIssue[]; heaviest: HeavyAgent[]; memFreePct: number; diskFreeGb: number; cpuLoad: number; at: number }
export interface HostPressure { machines: MachinePressure[]; /** Another computer that is online and not in trouble: where Move can send a heavy session. */ roomy: { machineId: string; label: string }[] }
export interface HostSignals { onBattery: boolean; thermal: 'unknown' | 'nominal' | 'fair' | 'serious' | 'critical'; idle: 'active' | 'idle' | 'locked' | 'unknown'; speedLimit?: number; lowPower?: boolean; metrics: { type: string; name?: string; pid: number; cpu: number; rssMb: number }[] }
export const UC_HEARTBEAT_MS = 10_000
export const UC_SAFETY_POLL_MS = 15_000
export const MAX_FILE_BYTES = 100 * 1024 * 1024

// ---- 3. Daemon local settings / state ----
export interface LocalSettings {
  localToolPermission: PermissionLevel
  /** Desktop only: Dictate anywhere, instant commands and Apple speech (each validated on read; see main/dictationLogic.ts and main/commands.ts). */
  dictation?: DictationPrefs
  commands?: CommandPrefs
  appleSpeech?: AppleSpeechPrefs
  localToolPermissionCeiling?: PermissionLevel
  localRoot?: string
  halted?: boolean
  /** Desktop only: show Tasks, Routines, models and approval controls; absent = off. */
  devMode?: boolean
  /** Desktop only: the app theme setting main last heard (a built-in id or 'system'); the next launch paints its window background from it before the page loads. */
  theme?: string
  /** Desktop only: with a remote server active, never fall back to this Mac's own server (the app runs as a thin client). */
  remoteOnly?: boolean
  /** Pre-rename name of `devMode`; read as a fallback only. */
  advancedMode?: boolean
  /** Desktop only: the old single remote server. Read as a fallback when `backends` is absent; kept mirrored to the active remote backend so an older build still follows it. Holds a secret; settings.json is 0600. */
  remoteServer?: ServerConnection | null
  /** Desktop only: every server this computer is paired to, the Mac's own local server first. Tokens live here and never reach the renderer. */
  backends?: Backend[]
  /** Desktop only: computers the owner took off `backends`, or that removed this one, each by every name it had (machine id, hosts). Nothing pairs with them by itself; pairing by hand clears it. */
  removedComputers?: string[][]
  /** Servers taken off the list whose computer's access here is still to end: this computer's own server did not answer then. */
  endLater?: { url: string; routes?: string[]; machineId?: string; name?: string; /** It matched none of the sign-ins there were then (device ids), and the owner was told. One made since is not its old access. */ among?: string[] }[]
  /** Desktop only: the backend the next launch uses. */
  activeBackendId?: string
  /** Desktop only: the quick-entry global shortcut (absent = default). */
  quickShortcut?: string
  /** Desktop only: left by the archived voice feature. Only `.shortcut` (the quick-entry shortcut) is still read, as a fallback for `quickShortcut`. */
  voice?: { shortcut?: string }
  /** Desktop only: meeting overlay shortcuts (absent = defaults). */
  overlay?: OverlaySettings
  /** Desktop only: SnapShots (absent = defaults, off). */
  snapShot?: SnapShotSettings
  /** Desktop only: what the owner allowed or blocked for a site in the Browser tab (settings.json). Absent key = ask. */
  sitePermissions?: SitePermissions
}
/** The quick-entry window's global shortcut until the owner picks another. */
export const DEFAULT_QUICK_SHORTCUT = 'Alt+Space'
export type SitePermKind = 'camera' | 'microphone' | 'geolocation' | 'notifications' | 'clipboard-read'
export type SitePermDecision = 'allow' | 'block'
/** Origin (`https://example.com`, `http://localhost:3000`) -> one remembered decision per permission. */
export type SitePermissions = Record<string, Partial<Record<SitePermKind, SitePermDecision>>>
export const VOICE_DEVICES = ['auto', 'gpu', 'cpu'] as const
export type VoiceDevice = (typeof VOICE_DEVICES)[number]
export const VOICE_IDLE_UNLOADS = ['never', 'now', '2m', '5m', '10m', '15m', '1h'] as const
export type VoiceIdleUnload = (typeof VOICE_IDLE_UNLOADS)[number]
/** Dictation languages the Voice page offers (whisper's ISO codes; `auto` detects). */
export const VOICE_LANGUAGES = [['auto', 'Auto-detect'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'], ['ru', 'Russian'], ['uk', 'Ukrainian'], ['tr', 'Turkish'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese'], ['sv', 'Swedish'], ['da', 'Danish'], ['fi', 'Finnish'], ['no', 'Norwegian'], ['cs', 'Czech'], ['el', 'Greek'], ['he', 'Hebrew'], ['id', 'Indonesian'], ['vi', 'Vietnamese']] as const
export const TALK_LISTENS = ['always', 'ptt'] as const
export type TalkListen = (typeof TALK_LISTENS)[number]
/** Spoken speed of Talk mode, in words per minute (macOS `say -r`). 160 is conversational. */
export const NATURAL_WPM = 160
export const TALK_WPM_MIN = 120
export const TALK_WPM_MAX = 220
export const TALK_SILENCE_MIN = 300
export const TALK_SILENCE_MAX = 2000
/** OpenAI `speed` that matches a words-per-minute rate (1.0 is slower than conversation). */
export const speechSpeed = (wpm: number): number => Math.round(Math.min(4, Math.max(0.25, wpm / 120)) * 100) / 100
/** What the Talk card shows: the call's phase, the mic, and the last few lines. */
export interface VoiceOverlayState {
  active: boolean
  agentId: string | null
  listen: TalkListen
  muted: boolean
  phase: 'listening' | 'thinking' | 'speaking'
  /** The sentence being spoken now. */
  caption?: string
  lines: { id: number; who: 'user' | 'assistant' | 'status'; text: string }[]
}
/** Apple's on-device speech (macOS 26 and later, desktop only). One helper call each: list the locales, prepare one (the first use downloads the model), transcribe 16 kHz audio. */
export type AppleSpeechResult = { ok: true; value: string } | { ok: false; code: 'unavailable' | 'unsupported-locale' | 'failed' }
/** This device's choice of Apple speech for dictation (desktop local settings, never on the server). `locale` is a BCP-47 tag; '' follows the Voice language. */
export interface AppleSpeechPrefs { on: boolean; locale: string }
export const DEFAULT_APPLE_SPEECH: AppleSpeechPrefs = { on: false, locale: '' }
/** One line from the on-device recogniser helper (Dictate anywhere and instant commands). */
export type AppleSttEvent = { t: 'ready' } | { t: 'partial'; text: string } | { t: 'final'; text: string } | { t: 'done' } | { t: 'error'; message: string } | { t: 'exit' }
/** Dictate anywhere (desktop, macOS). Off by default; the shortcut is registered only while on. */
export interface DictationPrefs { on: boolean; shortcut: string }
export const DEFAULT_DICTATION: DictationPrefs = { on: false, shortcut: 'Control+Option+D' }
/** Instant voice commands (desktop). A closed list: it grows only by code review and is deliberately not a setting. */
export const INSTANT_COMMAND_KINDS = ['open-app', 'window', 'media', 'search'] as const
export type InstantCommandKind = (typeof INSTANT_COMMAND_KINDS)[number]
export const WINDOW_POSITIONS = ['left', 'right', 'top', 'bottom', 'center', 'maximize', 'next-display'] as const
export type WindowPosition = (typeof WINDOW_POSITIONS)[number]
export const MEDIA_KEYS = ['play-pause', 'next', 'previous', 'volume-up', 'volume-down', 'mute'] as const
export type MediaKey = (typeof MEDIA_KEYS)[number]
/** Backstop only: a transcript with any of these whole words is never matched. The closed grammar is the real limit. */
export const INSTANT_COMMAND_DENY_WORDS: readonly string[] = [
  'send', 'sends', 'sending', 'sent', 'forward', 'reply', 'tweet', 'post', 'publish', 'share', 'submit', 'email', 'text', 'message',
  'pay', 'pays', 'paid', 'paying', 'payment', 'buy', 'buys', 'bought', 'buying', 'purchase', 'purchased', 'order', 'ordering', 'checkout', 'venmo', 'zelle', 'wire', 'transfer',
  'delete', 'deletes', 'deleted', 'deleting', 'remove', 'erase', 'trash', 'wipe', 'destroy', 'purge', 'rm', 'uninstall',
  'quit', 'close', 'kill', 'run', 'execute', 'type', 'shutdown',
]
/** `GET /api/voice`: can the composer dictate, and how. */
export interface VoiceInfo {
  dictation: { available: boolean; reason?: 'no_key' | 'not_installed' }
  transcriber: { chosen: string; effective?: string; openaiReady: boolean; fallback?: boolean }
  local: LocalWhisperStatus
  streaming: boolean
  language: string
  /** Live call transcription over a socket: the switch, and whether a key makes it usable now. Unverified. */
  live?: { enabled: boolean; ready: boolean }
  /** Spoken replies: OpenAI speech when a key exists (`POST /api/voice/speak`), else this Mac's voice. */
  tts?: { engine: 'openai' | 'local'; voices: string[] }
}
/** A model file already on this Mac that "Use existing" can link. */
export interface ExistingModel { id: string; path: string; mb: number; source: string }
export interface LocalWhisperStatus {
  /** whisper-cli path, null = not installed */
  binary: string | null
  /** Homebrew found (install button possible) */
  brew: boolean
  /** Linux: Install downloads whisper.cpp itself, no package manager. */
  direct?: boolean
  /** chosen model id, default 'base.en' */
  model: string
  /** binary && chosen model file present */
  ready: boolean
  models: { id: string; label: string; mb: number; ready: boolean; lang: 'en' | 'multi'; linked?: boolean }[]
  /** The speech model is held in memory right now. */
  loaded?: boolean
  installing?: boolean
  download?: { model: string; received: number; total: number | null }
  /** last install/download failure, plain sentence */
  error?: string
}
/** `GET /api/transcription` */
export interface TranscriptionInfo {
  transcriber: { chosen: string; effective?: string; openaiReady: boolean }
  local: LocalWhisperStatus
}
export type MicStatus = 'granted' | 'denied' | 'not-determined' | 'restricted'
/** Electron accelerators for the meeting assist overlay, plus the opt-in to hide it from screen share and capture. */
/** SnapShots: a global shortcut captures the frontmost window of another app into the active draft. Off until the owner turns it on. */
export interface SnapShotSettings { enabled: boolean; shortcut: string; /** Also attach the window's accessibility text (needs Accessibility). */ includeText: boolean; sound: 'off' | 'pop' | 'shutter'; flash: boolean; animation: boolean }
export const DEFAULT_SNAPSHOT_SETTINGS: SnapShotSettings = { enabled: false, shortcut: 'CommandOrControl+Alt+Shift+S', includeText: false, sound: 'pop', flash: true, animation: true }
/** What main sends the app window after a capture. */
export interface SnapShotCapture { image: ImageInput; appName: string; windowTitle: string; /** App icon as a data URL, when known. */ appIcon?: string; /** Accessibility text, when asked for and available. */ text?: string; /** Why text is missing when it was asked for. */ textNote?: string; animation: boolean }
export type SnapShotResult = { ok: true } | { ok: false; error: string }
export type OverlayShortcutKey = 'toggle' | 'say' | 'screen'
export interface OverlaySettings extends Record<OverlayShortcutKey, string> { hideFromShare: boolean }
export const DEFAULT_OVERLAY_SETTINGS: OverlaySettings = { toggle: 'CommandOrControl+Shift+Space', say: 'CommandOrControl+Shift+Enter', screen: 'CommandOrControl+Shift+.', hideFromShare: false }
export const SEARCH_ENGINES = [
  { id: 'duckduckgo', label: 'DuckDuckGo', host: 'duckduckgo.com', url: 'https://duckduckgo.com/?q=' },
  { id: 'google', label: 'Google', host: 'www.google.com', url: 'https://www.google.com/search?q=' },
  { id: 'bing', label: 'Bing', host: 'www.bing.com', url: 'https://www.bing.com/search?q=' },
  { id: 'brave', label: 'Brave Search', host: 'search.brave.com', url: 'https://search.brave.com/search?q=' },
  { id: 'kagi', label: 'Kagi', host: 'kagi.com', url: 'https://kagi.com/search?q=' },
  { id: 'ecosia', label: 'Ecosia', host: 'www.ecosia.org', url: 'https://www.ecosia.org/search?q=' },
  /** The owner's own address (Settings > searchTemplate): `%s` stands for the encoded query. `url` is empty; webUrl.searchUrl reads the template. */
  { id: 'custom', label: 'Custom', host: '', url: '' },
] as const
export type SearchEngineId = (typeof SEARCH_ENGINES)[number]['id']
/** The engines an instant command may search with: the named ones (a custom address is never used by voice). */
export type CommandSearchId = Exclude<SearchEngineId, 'custom'>
export const COMMAND_SEARCH_ENGINES = SEARCH_ENGINES.filter((e): e is Exclude<(typeof SEARCH_ENGINES)[number], { id: 'custom' }> => e.id !== 'custom')
/** The only targets an audit row may carry, per kind, so the server stores nothing free-form. `open-app` is one fixed token: app names are not a finite list. */
export const INSTANT_COMMAND_TARGETS: Record<InstantCommandKind, readonly string[]> = {
  'open-app': ['app'],
  window: WINDOW_POSITIONS,
  media: MEDIA_KEYS,
  search: COMMAND_SEARCH_ENGINES.map((e) => e.id),
}
/** `search: 'off'` lets a search phrase fall through: nothing leaves the Mac until the owner picks an engine. */
export interface CommandPrefs { on: boolean; search: CommandSearchId | 'off' }
export const DEFAULT_COMMAND_PREFS: CommandPrefs = { on: false, search: 'off' }
/** A custom search address: http(s), a host, and `%s` where the query goes. */
export const validSearchTemplate = (t: string): boolean => { try { const u = new URL(t.replace('%s', 'x')); return /^https?:$/.test(u.protocol) && !!u.hostname && t.includes('%s') } catch { return false } }
export const DEFAULT_LOCAL_SETTINGS: LocalSettings = { localToolPermission: 'ask' }
export type LocalAction = 'run-command' | 'read-file' | 'list-directory' | 'write-file' | 'read-messages' | 'send-message' | 'read-desktop' | 'act-desktop'
/** `standalone`: a headless daemon (no desktop app supervising it) that reads daemon-servers.json. The desktop never runs a second daemon beside a live one. */
export interface LocalExecDaemonState { pid: number; startedAt: number; generation: number; standalone?: boolean }
export interface LocalExecSupervisorState { pid: number; at: number }
/** One server a daemon serves, with the credential minted for it (never the device token behind it). `also`: its other addresses, `was`: those the owner took off it (never connected to): coding sessions may be filed under one; `own`: this computer's own server; `id`: the app's own entry for it (settings.json), which says which server it is and whether it may run things here. An older daemon ignores all four. */
export interface DaemonServer { url: string; credential: string; id?: string; also?: string[]; was?: string[]; own?: true }
/** Desktop -> supervised daemon at start. `servers` (the whole mesh, empty when only servers joined in the terminal may be served) wins over `credential` (the single active server) when present. `refused`: ids of servers whose owner removed this computer there: what runs here for them ends (one merely left out of `servers` may only be out of reach). */
export interface CredentialIpcMessage { type: 'boathouse-local-exec-credential'; credential: string; machineId: string; servers?: DaemonServer[]; refused?: string[] }
/** Desktop -> daemon later: the full list changed (a server added, removed, or a credential re-minted), or what a listed one may do here. */
export interface DaemonServersIpcMessage { type: 'boathouse-daemon-servers'; servers: DaemonServer[]; refused?: string[] }
/** Desktop -> daemon: the network may have changed (wake from sleep, Wi-Fi back); reconnect now instead of waiting out the backoff. */
export interface DaemonNudgeMessage { type: 'boathouse-daemon-nudge' }
/** Daemon -> desktop: this server rejected the credential (401); mint a fresh one and send the list again. */
export interface DaemonNeedCredentialMessage { type: 'boathouse-daemon-need-credential'; url: string }

// ---- Desktop preload API (section 5) ----
export interface ServerConnection { url: string; token: string }
/** One server this computer can use. `local` is this Mac's own server (token read from server.json, so `token` is empty). */
export interface Backend { id: string; name: string; url: string; token: string; kind: 'local' | 'remote'; pairedAt: number; lastUsedAt: number; grant?: PairGrant; secrets?: boolean; /** Joined by link and not opted in: this computer's daemon does not serve it. */ noServe?: boolean; /** Other addresses of the same server, after `url` in preference order; the fastest one answering is used on connect. */ routes?: string[]; /** Addresses the owner took off the list: coding sessions running here may still be filed under them. Never connected to. */ was?: string[]; /** Listed first in Environments. */ pinned?: boolean; /** That computer's own id, once known: tells whether it is paired with this one too. */ machineId?: string }
/** What the renderer gets: never the token. */
export interface BackendView { id: string; name: string; url: string; kind: 'local' | 'remote'; pairedAt: number; lastUsedAt: number; grant?: PairGrant; /** The backend the next launch uses. */ active: boolean; /** The backend this run is connected to (differs from `active` in the local fallback). */ running: boolean; removable: boolean; routes: string[]; pinned: boolean; /** The outside-agent MCP endpoint of this machine. */ mcpUrl: string }
export type BackendStatus = Record<string, 'online' | 'offline'>
/** One step of Check connection. `skip`: it does not apply, or an earlier step failed. */
export interface DiagStage { id: 'tailnet' | 'health' | 'token' | 'daemon'; label: string; status: 'ok' | 'fail' | 'skip'; detail: string; ms?: number }
/** What Check connection returns; `text` is the copyable report (never holds a token). */
export interface DiagReport { traceId: string; at: number; target: string; ok: boolean; stages: DiagStage[]; text: string }
/** One address of a machine, probed on /health. */
export interface RouteProbe { url: string; ok: boolean; rttMs: number; reason?: ProbeReason; /** Something answers there, but it did not prove it is this server. */ stranger?: boolean }
/** Which server this run uses. `fallback`: the local workspace, chosen because the configured home server was unreachable. `homeUrl`: the configured home server, when there is one. */
export interface WorkspaceInfo { mode: 'remote' | 'local'; fallback: boolean; homeUrl?: string }
export type PermKind = 'mic' | 'notifications' | 'files'
export type PermState = 'granted' | 'denied' | 'unknown'
export type PermsStatus = Record<PermKind, PermState>
/** What a pop-out window needs to know about its item (the main process re-validates it). */
/** `chat`: `id` is the Bot. `code`: `id` is the session, `kind` its Bot. `web`: `id` is the tab ref, `kind` its Bot. The other types are viewers. */
export interface PopOutItem { type: 'canvas' | 'doc' | 'file' | 'attachment' | 'ui' | 'chat' | 'code' | 'web'; id: string; title: string; version?: number; kind?: string }
export type DownloadState = 'progress' | 'done' | 'failed' | 'cancelled' | 'deleted'
/** One row of the owner's Downloads popover. No path: main keeps it. */
export interface DownloadRow {
  id: string
  name: string
  url: string
  mime: string
  received: number
  total: number
  started: number
  ended: number
  state: DownloadState
  /** Host the file came from, '' for a blob: or data page. */
  site: string
  openable: boolean
  viewable: boolean
  retryable: boolean
  /** A running download the owner paused (it can be resumed). */
  paused: boolean
  /** Files of this type open by themselves when they finish ("Always open files of this type"). */
  alwaysOpen: boolean
}
/** The owner's download choices, kept on this computer (main/downloads.ts). */
export interface DownloadPrefs {
  /** Ask where to save each file (a native Save panel) instead of saving into Downloads. */
  ask: boolean
  /** Extensions that open when they finish. Only types the open allowlist accepts. */
  alwaysOpen: string[]
}

/** Why the home server could not be reached (desktop main probe). */
export type ProbeReason = 'refused' | 'timeout' | 'dns' | 'tls' | 'unauthorized' | 'other'

/** Instead of a file's bytes: its address on the app's own server (`/api/...`), which the desktop streams to disk at any size. */
export interface FromServer { path: string }
export interface DesktopApi {
  environment: { platform: string; isDesktop: true; /** Right-click menus may be shown as real OS menus (never in e2e runs, where a native menu cannot be driven). */ nativeMenus?: boolean; /** main window only: macOS vibrancy is behind a transparent page */ vibrancy?: boolean; /** TABS_LOWFX: '1' forces the low-effects mode on, '0' off; unset asks the graphics renderer. */ lowFx?: string }
  getServerConnection(): Promise<ServerConnection & { workspace: WorkspaceInfo }>
  /** Relaunch into the home workspace if home answers now; otherwise stay and say so. */
  tryHome?(): Promise<{ ok: boolean; error?: string }>
  /** Mid-run outage of the connected remote: null when it answers again. `retryAt` is epoch ms of the next probe. */
  onReconnect?(cb: (s: { name: string; retryAt: number; others: boolean; reason?: ProbeReason } | null) => void): () => void
  retryHomeNow?(): Promise<void>
  /** Relaunch into the local workspace (the owner chose it from the outage banner). */
  workLocally?(): Promise<void>
  /** Is Tailscale installed and connected on this computer? */
  tailscaleStatus?(): Promise<TailscaleStatus>
  /** Stop publishing the server on the tailnet (`tailscale serve --https=443 off`) and return the new status. */
  tailscaleUnserve?(): Promise<TailscaleStatus>
  /** Tailscale installed, and its tailnet IPv4 from `tailscale ip -4` when there is one. */
  tailscaleIp?(): Promise<{ installed: boolean; ip?: string }>
  /** HTTP GET `http://ip:port/health` with a short timeout. */
  tailscaleReachable?(ip: string): Promise<boolean>
  /** The owner's other computers on Tailscale, each asked whether its Tabs answers. Empty when Tailscale is missing or not connected. */
  tailnetComputers?(): Promise<TailnetComputer[]>
  /** Turns pairing without a code, and by itself, on or off for the local server. */
  localAutoPair?(on: boolean): Promise<LocalServing>
  /** Pair this computer with a server using a code from its QR. Adds it to the backends list (re-pairing the same address updates its token). */
  pairWithHome?(s: { url: string; /** Absent: ask a server on the owner's tailnet that pairs without one. */ code?: string }): Promise<{ ok: boolean; error?: string; /** What the server's code granted this computer (chosen on the server by whoever made the code). */ grant?: PairGrant; secrets?: boolean; backendId?: string; name?: string; back?: PairBack }>
  /** Lets a paired computer use this one as well: offers it this computer's server, and waits a little for its app to take it. */
  pairBack?(backendId: string): Promise<PairBack | 'cancelled'>
  /** After a 401: rotate this computer's device token on the paired server (main stores it). `remote: false` = the local server, nothing to rotate. */
  refreshAuth?(): Promise<{ ok: boolean; remote: boolean; status?: number }>
  /** The backends list for the switcher (no tokens). */
  /** `first`: a phone is being added from now, so those already there are not news. */
  mintJoinBundle?(first?: boolean): Promise<JoinBundle>
  /** The phone that paired since `first`, on any server a code was made on, or null. */
  phonePaired?(): Promise<string | null>
  /** The local server's tailnet listener (always the local server, whichever backend is active). */
  localServing?(): Promise<LocalServing>
  localServe?(): Promise<LocalServing>
  mintComputerCode?(): Promise<ComputerCode>
  /** The computers paired with the local server (not phones, not this one), to show a new one pairing and connecting. */
  localComputers?(): Promise<LocalComputer[]>
  joinNodes?(link: string): Promise<{ ok: boolean; error?: string; results?: JoinResult[] }>
  /** The address (never the code) of a boathouse://pair link the owner just opened, once: the pair form starts from it. */
  takePairAddress?(): Promise<string | null>
  listBackends?(): Promise<BackendView[]>
  /** Health of every backend, probed in main with a short timeout. */
  backendStatus?(): Promise<BackendStatus>
  /** Makes `id` the active backend and relaunches. Resolves `{ ok: false }` instead of relaunching when the id is unknown. */
  switchBackend?(id: string): Promise<{ ok: boolean; error?: string }>
  renameBackend?(id: string, name: string): Promise<{ ok: boolean; error?: string }>
  /** Staged check of one backend: tailnet, /health, token, daemon link. */
  diagnoseBackend?(id: string): Promise<DiagReport>
  /** Probes every address of a backend; `best` is the one a connect would use. */
  probeRoutes?(id: string): Promise<{ probes: RouteProbe[]; best?: string }>
  /** Replaces the extra addresses of a remote backend (validated; the first address stays `url`). */
  setBackendRoutes?(id: string, routes: string[]): Promise<{ ok: boolean; error?: string }>
  pinBackend?(id: string, pinned: boolean): Promise<{ ok: boolean }>
  /** Removes a backend (never the local one). Removing the active one switches to local, relaunching. `end`: its computer loses its access to this one too. */
  removeBackend?(id: string, end?: boolean): Promise<{ ok: boolean; error?: string }>
  /** Whether the computer a backend is on can use this one's own server. `unknown`: that server does not answer now, as while Tabs uses another one. */
  canUseThis?(id: string): Promise<boolean | 'unknown'>
  /** Ends a computer's access to this one's own server, by its device id there. */
  endAccess?(deviceId: string): Promise<{ ok: boolean; error?: string }>
  /** This computer's stable machine id (the daemon's). */
  machineId?(): Promise<string>
  getLocalToolPermission(): Promise<PermissionLevel>
  setLocalToolPermission(p: PermissionLevel): Promise<void>
  /** Sets Electron's nativeTheme (window chrome + prefers-color-scheme); the native chrome follows the theme's light/dark base. */
  setTheme(t: Settings['theme']): Promise<void>
  /** Reports the Liquid Glass switch; main rebuilds the quick-entry window as a native-vibrancy panel (or the plain one). */
  setGlass?(on: boolean): Promise<void>
  /** Tells main the interface language in use (a catalog id) so the app menu, tray and native menus follow it. */
  setLocale?(id: string): Promise<void>
  /** The page's Reduce Transparency / Increase Contrast media query changed: main re-syncs vibrancy. */
  a11yChanged?(): void
  /** The window buttons the page draws itself, where the system draws none (a see-through Linux window). */
  windowControl?(what: 'minimize' | 'maximize' | 'close'): void
  /** Main's live vibrancy and contrast state (Reduce Transparency, Increase Contrast). */
  onA11y?(cb: (s: { vibrancy: boolean; highContrast: boolean; /** Maximized or full screen: a see-through Linux window drops its round corners. */ square?: boolean }) => void): () => void
  /** The accent for the selected Bot row and owner bubble, already darkened for white text. */
  onGlassAccent?(cb: (a: { fill: string; fg: string }) => void): () => void
  /** NM-005: the window's key state from main (BrowserWindow focus and blur, which also see a focused <webview> guest). */
  onWindowKey?(cb: (key: boolean) => void): () => void
  /** NM-003/NM-004: the macOS colours (`--sys-*`, `#rrggbb[aa]`) and accent, on load, on focus and when the system changes them. */
  onSystemLook?(cb: (l: { colors: Record<string, string>; accent: { accent: string; fg: string; graphite: boolean; multicolor: boolean }; dark: boolean; hour12?: boolean; locale?: string }) => void): () => void
  getDevMode(): Promise<boolean>
  /** The app's version (app.getVersion()). */
  appVersion?(): Promise<string>
  /** The app's own updates: Check for Updates, download, restart. Missing outside the desktop app. */
  updates?: { status(): Promise<DesktopUpdateStatus>; check(): Promise<DesktopUpdateStatus>; download(): Promise<DesktopUpdateStatus>; install(): Promise<void>; onStatus(cb: (s: DesktopUpdateStatus) => void): () => void }
  /** The `tabs` command line launcher (Settings > About). Missing outside the desktop app. */
  cliCommand?: { status(): Promise<CliCommandStatus>; install(): Promise<{ ok: boolean; error?: string; path?: string }>; uninstall(): Promise<{ ok: boolean; path: string }>; addToPath(): Promise<{ ok: boolean; error?: string; file?: string; changed?: boolean }> }
  setDevMode(on: boolean): Promise<void>
  /** Thin-client mode: with a remote active, never start or fall back to the local server. */
  getRemoteOnly?(): Promise<boolean>
  setRemoteOnly?(on: boolean): Promise<void>
  /** Tells main which Bot's chat is on screen (null: not a chat view) so approvals for other chats still notify while focused. */
  setVisibleChat?(agentId: string | null): Promise<void>
  /** The coding sessions whose tab is on screen right now (ids), so a note about one the owner is looking at stays quiet. */
  setViewingCode?(sessionIds: string[]): Promise<void>
  /** How many coding sessions are unread: the dock badge (when no approval is pending) and the window title mirror it. */
  setCodeUnread?(count: number): Promise<void>
  /** The remote server the next launch uses (url only, never its token); null when the local one is active. */
  getRemoteServer(): Promise<{ url: string } | null>
  openExternal(url: string): Promise<void>
  /** Whether Tabs is the macOS default web browser, and (on a click in Settings) asks macOS to make it so. Absent off macOS. */
  defaultBrowser?: { isDefault(): Promise<boolean>; setDefault(): Promise<boolean> }
  /** Owner tabs only: opens the page in Chrome (the default browser when Chrome is missing). */
  openInChrome?(url: string): Promise<'chrome' | 'default' | 'bad-url'>
  /** HTML files as web pages (main/htmlPages.ts): `open` registers a file or Library file and answers the address its webview loads; `served` lists the Library file ids a page has read (for live reload); `source` is a folder page's own html text (View source). */
  htmlPage?: {
    open(src: { kind: 'path'; path: string; sessionId?: string } | { kind: 'library' | 'attachment'; id: string; name: string }): Promise<{ ok: true; url: string; name: string; net: boolean } | { ok: false; error: string }>
    /** The owner's "Allow internet for this page" switch: the page's new address (it moves to its own origin when on), remembered by the page's content hash. */
    net(src: { kind: 'path'; path: string; sessionId?: string } | { kind: 'library' | 'attachment'; id: string; name: string }, on: boolean): Promise<{ ok: true; url: string; name: string; net: boolean } | { ok: false; error: string }>
    /** Whether the page showing at this address may use the internet now (an edited page loses it). */
    netState(token: string): Promise<boolean>
    served(token: string): Promise<string[]>
    source(token: string): Promise<string | null>
    /** A folder page's file (or one it loaded) changed on disk. */
    onChanged(cb: (e: { token: string }) => void): () => void
  }
  /** Browser tabs (main/web.ts). Popups and swallowed shortcuts arrive as events; logins move main <-> server only, so no cookie value reaches the page code. */
  web?: {
    onOpen(cb: (e: { guestId: number; url: string; /** Opened behind the current tab (⌘/Ctrl-click, middle-click, "Open link in new tab"): stay on this tab. */ background?: boolean; /** "Open link in new window": a fresh tab shown in its own window. */ window?: boolean; /** "Open link in incognito window" / "Open link as <profile>": the profile that window opens in (with `window`). */ profile?: string }) => void): () => void
    onDownload(cb: (e: { name: string; ok: boolean }) => void): () => void
    /** A page tried to open a popup or window with no click behind it and was blocked (main/popups.ts). `count` 0 = clear the chip (the tab navigated or it was answered). */
    onPopupBlocked(cb: (e: { guestId: number; site: string; count: number }) => void): () => void
    /** Answer the "Popup blocked" chip: true = open it and always allow this site, false = open it once, null = dismiss. */
    certProceed(guestId: number, url: string): Promise<boolean>
    certInfo(guestId: number, url: string): Promise<{ issuer: string; subject: string; validFrom: string; validTo: string; sha256: string } | null>
    popupAnswer(guestId: number, answer: boolean | null): Promise<void>
    /** Two-finger swipe or the mouse's Back/Forward button (main/web.ts): step the front Browser tab. */
    onNav(cb: (dir: string) => void): () => void
    /** Developer menu: JavaScript console or view source for one owner tab (main/webMenu.ts). */
    dev(guestId: number, k: 'console' | 'source' | 'inspect' | 'save-page' | 'save-pdf'): Promise<void>
    /** The tab's session history (long-press Back or Forward): entries in order with the current index. */
    /** Save the whole page as a PNG under browser-artifacts; its path, or null. */
    /** Saves the page as a PNG in browser-artifacts (older ones past `keepDays` are deleted first); the file and the picture back, null when the page cannot be captured. */
    capture(guestId: number, keepDays?: number): Promise<{ file: string; png: string } | null>
    /** Screen recording (main/webRecording.ts). `recBegin` starts watching input on a tab and gives its page size in CSS pixels (null: not a recordable tab); `recFrame` is one JPEG of the page; `recWrite` adds the next piece of the video to its file on disk (false: the disk is nearly full, or not a tab being recorded); `recSave` finishes that file under browser-artifacts (null: there is none); `recEnd` stops watching. */
    recBegin(guestId: number, input: boolean): Promise<{ w: number; h: number } | null>
    recFrame(guestId: number, maxW: number): Promise<Uint8Array | null>
    recWrite(guestId: number, bytes: Uint8Array, ext: 'mp4' | 'webm'): Promise<boolean>
    recSave(guestId: number, keepDays?: number): Promise<string | null>
    recEnd(guestId: number): Promise<void>
    /** Input on a tab being recorded (owner presses and keys, a Bot's cursor target), in the page's CSS pixels. */
    onRecInput(cb: (e: { guestId: number; k: 'mouse' | 'glide'; x: number; y: number } | { guestId: number; k: 'key'; label: string }) => void): () => void
    /** A Bot asked to start or stop recording one of its tabs: answer with recReply. */
    onRecCmd(cb: (e: { id: string; op: 'start' | 'stop'; guestId: number }) => void): () => void
    recReply(id: string, result: { ok: true; path?: string; bytes?: number; secs?: number; truncated?: boolean; why?: 'size' | 'disk' } | { ok: false; error: string }): Promise<void>
    /** Set the page's prefers-color-scheme (system clears it). */
    appearance(guestId: number, mode: 'system' | 'light' | 'dark'): Promise<boolean>
    /** Page zoom of an owner's tab: one Chrome step in or out, or back to the default. */
    zoom(guestId: number, op: 'in' | 'out' | 'reset'): Promise<void>
    /** The tab's zoom changed (or loaded a saved level): percent, and the default percent (no chip when equal). */
    onZoom(cb: (e: { guestId: number; percent: number; def: number }) => void): () => void
    /** The tab hover card's extras: the page's renderer memory in MB and a small preview picture (data URL); empty when the page cannot be read. */
    hoverInfo(guestId: number): Promise<{ memoryMb?: number; preview?: string }>
    navList(guestId: number): Promise<{ entries: { title: string; url: string }[]; index: number }>
    /** Go to an entry of navList. */
    goToIndex(guestId: number, index: number): Promise<void>
    /** A page's icon as a data: URL (fetched in main through the tab's session; the app's CSP blocks remote images). */
    onFavicon(cb: (e: { origin: string; dataUrl: string }) => void): () => void
    /** The cached icon for a page's site, else null. `probe` also tries the site's /favicon.ico (a Bot's browser page). */
    favicon(url: string, probe?: boolean): Promise<string | null>
    onKey(cb: (k: { key: string; code: string; shift: boolean; meta: boolean; control: boolean; alt: boolean }) => void): () => void
    /** Hand this page's site login (the site and its subdomains only) to a Bot's browser. */
    share(agentId: string, url: string): Promise<{ ok: true; site: string; shared: number } | { ok: false; error: string }>
    /** Copy the Bot browser's cookies for the shared site back into the tab session. Returns how many. */
    take(agentId: string, url: string): Promise<number>
    /** The readable text of a Browser tab (by its webview's id), capped, read in main in an isolated world. Never cookies or form values. */
    /** The owner's Browser session holds a Google sign-in (a boolean; never a cookie value). */
    googleSignedIn(): Promise<boolean>
    /** The best icon for the page in this owner webview (apple-touch-icon or manifest icon before the favicon), a data: URL, or null. */
    pageIcon(guestId: number): Promise<string | null>
    /** Tell main this owner webview is a pinned site (its home address) or not (null): its links to other sites open as tabs. */
    pinned(guestId: number, home: string | null): Promise<void>
    pageText(guestId: number): Promise<{ ok: true; title: string; url: string; selection: string; text: string; chars: number; truncated: boolean } | { ok: false; error: string }>
    /** "Point at" (owner tabs): the element under a point (px from the webview's top-left), read in main in an isolated world and bounded. `commit` false = hover (tag and box), true = the pick. */
    pick(guestId: number, x: number, y: number, commit: boolean): Promise<{ ok: true; zoom: number; hover?: { tag: string; box: { x: number; y: number; w: number; h: number } }; element?: { tag: string; role?: string; name?: string; selector: string; text: string; html: string; box: { x: number; y: number; w: number; h: number }; url: string; title: string } } | { ok: false }>
    /** Annotation: a cropped picture (PNG base64) of the rectangle (px from the webview's top-left). */
    shot(guestId: number, x: number, y: number, w: number, h: number): Promise<{ ok: true; png: string; width: number; height: number } | { ok: false }>
    /** The wheel over the pick overlay, passed to the page under it. */
    pickWheel(guestId: number, x: number, y: number, dx: number, dy: number): void
    /** Live style tweak on the page under annotation (P91): `read` the computed values, `set` one checked property inline, `revert` all. Values are computed strings, never trusted. */
    style(guestId: number, mode: 'read' | 'set' | 'revert', selector?: string, property?: string, value?: string): Promise<{ ok: true; values: Record<string, string>; previous?: string } | { ok: false }>
    /** A page asked for camera, microphone, location, notifications or the clipboard: the host shows the prompt. `onPermissionEnd` = the request is over (tab left, timed out). */
    onPermission(cb: (e: { reqId: string; guestId: number; origin: string; kinds: SitePermKind[] }) => void): () => void
    onPermissionEnd(cb: (e: { reqId: string }) => void): () => void
    /** An owner page was granted pointer lock (no end signal exists for a webview): the host shows a timed "Press Esc to exit". */
    onPointerLock(cb: (e: { guestId: number }) => void): () => void
    /** A page was allowed the camera, microphone or screen: its tab shows the recording dot until it navigates. */
    onCapture(cb: (e: { guestId: number; kinds: string[] }) => void): () => void
    /** true/false = the owner chose (remembered); 'once' = allowed this time only (Allow this time); null = closed without choosing (denied once, not remembered). */
    permissionAnswer(reqId: string, allow: boolean | 'once' | null): Promise<void>
    /** Clears the cookies, storage and cache the owner's browser holds for one site (site-info bubble). */
    clearSiteData(origin: string, profile?: string): Promise<void>
    /** Empties a profile's HTTP cache (all sites: Chromium keeps one cache per profile). */
    clearCache(profile?: string): Promise<void>
    sitePermissions: { get(): Promise<SitePermissions>; set(origin: string, kind: SitePermKind, value: 'allow' | 'block' | 'ask'): Promise<SitePermissions>; forget(origin: string): Promise<SitePermissions> }
  }
  /** Passkeys Tabs keeps itself (main/passkeys.ts). Keys never reach the renderer. */
  passkeys?: {
    list(): Promise<PasskeyInfo[]>
    remove(id: string): Promise<void>
    status(): Promise<PasskeyStatus>
    /** Resolves with what is wrong, or null when it changed. */
    changePin(old: string, next: string): Promise<string | null>
    onAsk(cb: (e: PasskeyAsk) => void): () => void
    onEnd(cb: (e: { id: string }) => void): () => void
    /** Resolves with what is wrong (the prompt stays open), or null when it was taken. */
    answer(id: string, reply: PasskeyReply): Promise<string | null>
  }
  /** Browser profiles (main/webProfiles.ts): the named ones and which one new tabs open in. Default and Private are built in and not in `list`. */
  webProfiles?: {
    list(): Promise<{ list: { id: string; name: string }[]; def: string }>
    add(name: string): Promise<{ ok: true; id: string } | { ok: false; error: string }>
    rename(id: string, name: string): Promise<{ ok: boolean; error?: string }>
    setDefault(id: string): Promise<{ ok: boolean; error?: string }>
    remove(id: string): Promise<{ ok: boolean; error?: string }>
    /** Cookies, storage and cache of one profile (`default`, `private` or a named id). */
    clear(id: string): Promise<{ ok: boolean; error?: string }>
    onChange(cb: (p: { list: { id: string; name: string }[]; def: string }) => void): () => void
  }
  /** The owner's Browser downloads (main/downloads.ts). Owner window only: a Bot has no way to list, open or reveal these. Rows carry no file path; every action names an id and main resolves it. */
  downloads?: {
    list(): Promise<DownloadRow[]>
    onChange(cb: (rows: DownloadRow[]) => void): () => void
    cancel(id: string): Promise<void>
    pause(id: string): Promise<boolean>
    resume(id: string): Promise<boolean>
    /** Turn "Always open files of this type" on or off for the type of this download. */
    alwaysOpen(id: string, on: boolean): Promise<boolean>
    prefs(): Promise<DownloadPrefs>
    setAsk(on: boolean): Promise<DownloadPrefs>
    forgetType(ext: string): Promise<DownloadPrefs>
    remove(id: string): Promise<void>
    clear(): Promise<void>
    retry(id: string): Promise<boolean>
    /** Open with the default app (refused for programs and scripts). */
    open(id: string): Promise<boolean>
    reveal(id: string): Promise<boolean>
    folder(): Promise<void>
    /** The address of the viewer tab for a finished file (a narrow protocol served from main, never file://), or null when it cannot be shown. */
    view(id: string): Promise<{ url: string; name: string } | null>
  }
  /** The Bot's browser as real tabs (main/botRelay.ts): main asks the renderer to mount a Bot webview, the renderer reports its webContents id. */
  botweb?: {
    onOpen(cb: (e: { key: string; agentId: string; url: string; /** A Preview tab a Bot opened (loopback only), not a Bot web tab. */ preview?: boolean }) => void): () => void
    onClose(cb: (e: { key: string }) => void): () => void
    onReveal(cb: (e: { key: string }) => void): () => void
    /** The Bot just clicked or typed on this tab: `rect` is the element's box in the page's CSS pixels (numbers only, never page data). */
    onAct(cb: (e: { key: string; kind: 'click' | 'type'; /** A short generic label ("Clicking", "Typing"): never page text. */ caption: string; rect: { x: number; y: number; w: number; h: number } }) => void): () => void
    /** The relay socket to the server closed: every cursor, edge and Driving mark drops. */
    onRelayClosed(cb: () => void): () => void
    /** The owner clicked, typed or scrolled in this tab (a Bot's tab, or one handed to a Bot): main saw real input there, never the Bot's own. */
    onOwnerInput(cb: (e: { guestId: number }) => void): () => void
    ready(key: string, guestId: number): Promise<void>
    closed(key: string): Promise<void>
    /** The owner hands THIS tab (an owner webview, by its guest id) to a Bot: the Bot drives that very tab, on its site only. Main refuses banks and anything but a website tab. */
    handTab(agentId: string, guestId: number): Promise<{ ok: true; site: string } | { ok: false; error: string }>
    /** Take the tab back: the Bot stops driving it. */
    takeBackTab(guestId: number): Promise<void>
    /** Which Bot's tab set an owner web tab (by guest id) is in: scopes the owner tabs a Bot is told about. */
    ownerTab(guestId: number, botId: string): Promise<void>
    handedTabs(): Promise<{ guestId: number; agentId: string }[]>
    /** A tab was handed to a Bot (agentId) or is its owner's again (null). */
    onHanded(cb: (e: { guestId: number; agentId: string | null }) => void): () => void
    /** A Bot handed its page back: open it as a tab of the owner. */
    onOpenOwner(cb: (e: { agentId: string; url: string }) => void): () => void
  }
  /** Copy logins from this computer's Chrome import to Bots on the server (main/botLoginCopy.ts). Values are read and sent by main; this window only names Bots and sites. */
  botLogins?: {
    candidates(): Promise<LoginCandidate[]>
    copy(req: CopyLoginsRequest): Promise<CopyLoginsResult>
  }
  /** The address bar's helpers (main/omnibox.ts): suggestions from the search engine's own endpoint (only asked when Settings > Search suggestions is on) and the clipboard text for Paste and go. */
  omnibox?: {
    suggest(engine: SearchEngineId, query: string): Promise<string[]>
    clipboardText(): Promise<string>
  }
  /** The owner's own Chrome import for the Browser tab (main/chromeOwner.ts). Saved passwords stay in main: the lists below carry site and username only. */
  chromeOwner?: {
    /** Browsers found on this Mac that can be imported from. */
    sources(): Promise<OwnerSource[]>
    profiles(source?: BrowserSourceId): Promise<OwnerProfile[]>
    run(profile: string, want: OwnerWant, source?: BrowserSourceId, into?: string): Promise<OwnerRunResult>
    /** Stops a running import before anything is written. */
    cancel?(): Promise<void>
    /** Counts what the profile holds, only when the owner asks. */
    peek?(profile: string, source?: BrowserSourceId): Promise<OwnerPeek>
    onProgress(cb: (step: keyof OwnerWant | 'save') => void): () => void
    status(): Promise<OwnerCounts & { importedAt: number }>
    /** Linux without a system keyring: imported data is only lightly protected on disk. */
    weakStorage?(): Promise<boolean>
    removeAll(): Promise<void>
    passwords: { list(): Promise<OwnerLoginInfo[]>; remove(id: string): Promise<void>; removeAll(): Promise<void> }
    /** The saved logins that match the page in this Browser tab (main reads the address itself). */
    autofill: {
      list(guestId: number): Promise<OwnerLoginInfo[]>
      fill(guestId: number, id: string): Promise<{ ok: boolean; error?: string }>
      /** Settings > Browser > Autofill passwords (default on). Off: nothing fills or offers a picker by itself; the key menu still fills on a click. */
      enabled(): Promise<boolean>
      setEnabled(on: boolean): Promise<void>
      /** A sign-in field took focus (or lost it: field null) on a page with saved accounts; x, y (field bottom-left), w, h are in px from the page's top-left. Site and username only. */
      /** Test seam: exists only when the app runs with TABS_E2E=1 (fixture logins, in memory). */
      e2eSeed?(logins: { origin: string; username: string; secret: string }[]): Promise<void>
      onFocus(cb: (e: { guestId: number; field: { x: number; y: number; w: number; h: number } | null; accounts: OwnerLoginInfo[] }) => void): () => void
    }
    /** Does the page in this Browser tab show a sign-in form (true or false; main looks, the page's text never leaves it). */
    loginForm(guestId: number): Promise<boolean>
    /** Brings only this page's site (its cookies and saved logins) from a Chrome profile. Owner gesture; main reads the page's address itself. */
    runSite(guestId: number, profile: string, source?: BrowserSourceId): Promise<{ ok: true; cookies: number; passwords: number } | { ok: false; error: string }>
    sites(query: string): Promise<OwnerSite[]>
    /** The bookmarks-bar items only, in Chrome's order (the Open box's favorites). Empty until a Bookmarks import that carries the bar flag. */
    favorites(): Promise<OwnerSite[]>
    /** Every imported bookmark with its folder path, for the one-time copy into the owner's own bookmarks. */
    bookmarkRows?(): Promise<OwnerSite[]>
    /** The Open box before typing: favorites (bookmarks) and recent pages. Both empty when nothing is imported. */
    home(): Promise<{ favorites: OwnerSite[]; recent: OwnerSite[] }>
    /** The most visited pages (one per site), for the address bar's first drop-down. */
    top(botId?: string): Promise<OwnerSite[]>
    /** The History page: every recorded or imported visit, newest first, narrowed by `q` (title or address words). */
    history(q: string, botId?: string): Promise<OwnerSite[]>
    /** The Bot whose tab set this owner page is in: its visits are filed under that Bot (per-project History and most visited). */
    tabBot(guestId: number, botId: string): Promise<void>
    /** Shift+Delete on a suggestion: removes that page from history (bookmarks stay). True when a row went. */
    forget(url: string): Promise<boolean>
    /** Test seam: exists only when the app runs with TABS_E2E=1 (fixture history and bookmarks, in memory). */
    e2eHistory?(d: { history?: (OwnerSite & { visits?: number })[]; bookmarks?: OwnerSite[] }): Promise<void>
    /** Address-bar autocomplete from local history and bookmarks only (no network suggestions). */
    suggest(text: string): Promise<OwnerSuggest>
    /** "Clear browsing history": every visited page, recorded here or imported. Bookmarks stay. */
    clearHistory(): Promise<void>
  }
  /** Open a link from a widget card: https on the Google web apps only (checked in main). */
  openWidgetUrl(url: string): Promise<void>
  /** Delivered files: native Save dialog (the owner picks the path); true once written. `key` only labels the file for a later reveal. */
  saveDelivered(key: string, name: string, data: ArrayBuffer | FromServer): Promise<boolean>
  /** Export a markdown doc: native Save dialog, then writes the markdown / standalone html, or prints the html to PDF. false = cancelled. `assets` (md only): images written beside the .md at their relative paths. */
  exportDoc(name: string, format: 'md' | 'html' | 'pdf', payload: string, assets?: { path: string; data: ArrayBuffer }[]): Promise<boolean>
  /** Standalone page for a compiled tsx canvas (kit runtime inlined); null when the kit is not built. */
  canvasPage(js: string): Promise<string | null>
  /** An ```html preview block's page address in the sandboxed canvas scheme (scripts run, nothing goes out), or null when it cannot be shown that way. */
  canvasSnippet(html: string): Promise<string | null>
  /** Show a delivered file in Finder: the copy saved earlier, else (when `data` is given) a copy written under the app's own folder. false = needs `data`. */
  revealDelivered(key: string, name: string, data?: ArrayBuffer | FromServer): Promise<boolean>
  /** Native file drag out (P25): stage a copy under the app's folder, then call startDrag from the dragstart event. macOS and Windows only. */
  stageDrag(key: string, name: string, data: ArrayBuffer | FromServer): Promise<boolean>
  startDrag(key: string): void
  /** Open a private copy of a Word/Excel/PowerPoint file in the OS default app and watch it for saves. Main issues the id. Desktop only. */
  openOfficeCopy(name: string, data: Uint8Array): Promise<{ id: string } | { error: string }>
  /** The copy's current bytes (undefined once closed). */
  readOfficeCopy(id: string): Promise<Uint8Array | undefined>
  /** Stop watching and delete the copy. */
  closeOfficeCopy(id: string): Promise<void>
  /** The default app saved a different file: fires after the write settles. */
  onOfficeChanged(cb: (e: { id: string; size: number }) => void): () => void
  /** Show a file (or folder) of the Bot's files folder in Finder. Desktop only. */
  revealPath(file: string): Promise<boolean>
  /** Whether `copyFile` would take this path: a regular file (links resolved) under the home or temp folder. Desktop only. */
  canCopyFile(file: string): Promise<boolean>
  /** Put the file itself on the system clipboard, to paste into a file manager or a chat app. false = a folder, a missing file, or one outside the home and temp folders. Desktop only. */
  copyFile(file: string): Promise<boolean>
  /** Diagnostics > Resource monitor: power source, Low Power Mode, idle, thermal state, CPU speed limit and Electron's own process metrics. Desktop only. */
  hostSignals(): Promise<HostSignals>
  /** Start an OS drag of a file (Finder, another app); false when it is not an existing absolute file. Desktop only. */
  startFileDrag(file: string | string[]): Promise<boolean>
  /** Open a file of the Bot's files folder in VS Code (vscode://file), else in the OS default app. false = no such file. Desktop only. */
  /** Open a folder or file on another computer in a local editor over SSH (a deep link built in main from `host`). false = the editor has no remote link or the host is not valid. */
  openRemoteEditor(editor: string, host: string, file: string, pos?: { line: number; column?: number }): Promise<boolean>
  /** Editor ids whose app is installed on this computer (see EDITOR_APPS in main/openInEditor.ts). */
  installedEditors(): Promise<string[]>
  /** Copy a file into the Downloads folder (never overwriting) and show it in Finder. Returns the new path, or false for a missing or out-of-bounds path. */
  downloadFile(file: string): Promise<string | false>
  /** A text file under the home or temp folder, read-only, capped at 1 MB. `truncated` when cut. false = not a readable text file. */
  readTextFile(file: string): Promise<{ text: string; truncated: boolean } | false>
  openInEditor(file: string, editor?: string, pos?: { line: number; column?: number }): Promise<'vscode' | 'cursor' | 'default' | false>
  /** Open a file with the operating system's default app. Desktop only. */
  /** Opens the macOS privacy pane for the iMessage permissions. The renderer names the pane, never a URL. */
  openPrivacyPane(pane: ImsgPane | 'screen' | 'accessibility'): Promise<void>
  /** First-run permissions: mic, notifications and Full Disk Access ('granted' off macOS). */
  perms?: {
    status(): Promise<PermsStatus>
    ask(kind: PermKind): Promise<PermsStatus>
  }
  /** Native folder picker; the absolute path, or null when cancelled. */
  pickFolder(): Promise<string | null>
  /** The real path of a File from a drop (Electron no longer exposes File.path); '' when it has none. */
  pathForFile(file: File): string
  /** Native picker for a plugin package (folder or .zip); contents are read here so a remote server can stage them. */
  pickPackage(): Promise<PickedPackage | null>
  /** Start a one-shot loopback listener on this machine; returns the redirect URI to give the server. */
  oauthListen(ports?: number[]): Promise<{ redirectUri: string }>
  /** Open `url` in the system browser and resolve with the callback's code and state (rejects on error or after 5 minutes). */
  oauthResult(url: string): Promise<{ code: string; state: string; iss?: string; error?: string }>
  stopAll?(): Promise<void>
  resume?(): Promise<void>
  onNavigate?(cb: (view: string) => void): () => void
  /** The owner's bookmarks and whether the bar is always shown, for the menu bar's Bookmarks menu (main rebuilds it). */
  bookmarksMenu?(items: Bookmark[], bar: boolean): void
  /** Focus moved into or out of an <iframe> of this window (canvas, html preview): main then forwards the app's shortcuts a frame would swallow (main/appKeys.ts). */
  /** The effective keybindings (id -> chord): main forwards these from pages and shows them in the menu. */
  setChords?(chords: Record<string, string>): void
  /** What the menu bar needs to know about the window (front tab, layout, sidebar...): main flips labels, checks and enabled flags (main/appMenu.ts MenuState). */
  /** The macOS Text Replacements (System Settings > Keyboard), for the composer and opted-in prose fields. */
  textReplacements?(): Promise<{ on?: number; replace?: string; with?: string }[]>
  menuState?(state: Record<string, unknown>): void
  frameFocus?(inFrame: boolean): void
  /** Open a doc/canvas/file in its own window (one per item; focuses it if open). Desktop only. */
  popOut?(item: PopOutItem): Promise<void>
  /** Close the item's pop-out window and open the item in the main window's viewer. */
  dock?(item: PopOutItem): Promise<void>
  /** The main window: an item was docked from a pop-out. Returns an unsubscribe. */
  onDock?(cb: (item: PopOutItem) => void): () => void
  /** Fires when the main window is closed to the tray: anything holding the microphone must let go. Returns an unsubscribe. */
  onWindowHidden?(cb: () => void): () => void
  /** Is this window on screen? False when it is closed to the tray or minimised (and, on macOS, fully covered). `document.hidden` cannot say: the app's windows run unthrottled, so a hidden one still reads "visible". */
  windowShown?(): boolean
  /** Fires when that changes. Returns an unsubscribe. */
  onWindowShown?(cb: () => void): () => void
  /** macOS native full screen entered or left (the window's traffic lights go away). Fires once on load if already full screen. Returns an unsubscribe. */
  onFullScreen?(cb: (on: boolean) => void): () => void
  /** Shows a menu as a real OS menu; resolves the index path of the chosen item, or null when it was dismissed. */
  showMenu?(items: unknown[], pos?: { x: number; y: number }): Promise<number[] | null>
  /** File > Open File…: pick an HTML file from disk and open it as a page tab. */
  openFile?(): Promise<void>
  /** Window > Task Manager: the processes behind the app (pages by tab title), and ending a page's process. */
  taskManager?: { list(): Promise<{ pid: number; name: string; kind: 'page' | 'app' | 'process'; memoryMB: number; cpu: number; canEnd: boolean }[]>; end(pid: number): Promise<boolean> }
  /** Cmd+Q was pressed once: show the 'Hold ⌘Q to quit' hint. */
  onQuitHint?(cb: () => void): () => void
  /** The traffic lights' real place (macOS): origin x, centre y and cluster width in CSS px, sent after the window shows and after each reload. */
  onChromeMetrics?(cb: (m: { x: number; cy: number; w: number }) => void): () => void
  /** A coding note delivered as an in-app toast (Settings > Coding): the target to open and the words. */
  onCodeToast?(cb: (t: { target: string; text: string }) => void): () => void
  /** Touch ID (confirm dialog off macOS). Unavailable on a remote server: `available()` is false and the calls reject. */
  touchid?: {
    available(): Promise<boolean>
    /** Prompt, then approve with a proof; the server verifies it. */
    approve(approvalId: string, nonce: string, reason: string, actionHash: string): Promise<void>
    /** Prompt, then return the value (show it for 10 s at most). */
    reveal(secretId: string, reason: string): Promise<string>
    /** Prompt, then return a one-shot {nonce, proof} for loosening a Touch ID secret (no value is fetched). */
    authorize(secretId: string, reason: string): Promise<{ nonce: string; proof: string }>
  }
  /** Open a coding session in its maker's own desktop app on this computer, by that engine's session id. */
  coding?: { openNative(engine: 'claude-code' | 'codex', sessionId: string): Promise<'opened' | 'no-app' | 'failed'> }
  /** Talk mode (macOS): the microphone permission, this Mac's voice, and the fn push-to-talk and "Hey Tabby" helpers. Absent where the desktop build has no voice. */
  talk?: {
    micStatus(): Promise<string>
    askMic(): Promise<boolean>
    openMicSettings(): Promise<void>
    openInputSettings(): Promise<void>
    /** Speak on this Mac's speakers (the fallback when the page cannot play the audio itself). Resolves when done or stopped. */
    say(text: string, o?: { voice?: string; wpm?: number }): Promise<void>
    /** The same speech as 16-bit WAV bytes, so the page plays it and the echo canceller can subtract it from the mic. Null when unavailable. */
    sayAudio(text: string, o?: { voice?: string; wpm?: number }): Promise<Uint8Array | null>
    stopSaying(): Promise<void>
    listVoices(): Promise<{ name: string; lang: string }[]>
    /** `fn` when the helper sees the fn (Globe) key, else the fallback shortcut toggles. */
    pttMode(): Promise<'fn' | 'shortcut'>
    /** Open or close the fn push-to-talk helper (it asks for Input Monitoring, so only while a push-to-talk call is open). */
    setPtt(on: boolean): Promise<void>
    /** Arm or stop the on-device "Hey Tabby" listener. */
    setWake(on: boolean): Promise<void>
    onPtt(cb: (phase: 'down' | 'up') => void): () => void
    onWake(cb: () => void): () => void
    onWakeState(cb: (s: { armed: boolean; reason?: string }) => void): () => void
  }
  meetings?: MeetingsDesktopApi
  /** Apple's on-device speech (macOS 26+). `available` is empty when the helper or the OS is missing. */
  appleSpeech?: {
    available(): Promise<string[]>
    prepare(locale: string): Promise<AppleSpeechResult>
    /** A 16 kHz mono 16-bit WAV (at most five minutes). */
    transcribe(locale: string, pcm: Uint8Array): Promise<AppleSpeechResult>
    getSettings(): Promise<AppleSpeechPrefs>
    setSettings(patch: Partial<AppleSpeechPrefs>): Promise<AppleSpeechPrefs>
  }
  /** Restarts Chromium's audio service when the microphone sticks. Resolves false when there was nothing to restart. */
  restartAudioService?(): Promise<boolean>
  /** Instant commands. Settings and status only: no channel here runs a command or reaches the act helper. */
  commands?: {
    getSettings(): Promise<CommandPrefs>
    setSettings(patch: Partial<CommandPrefs>): Promise<CommandPrefs>
    status(): Promise<{ accessibility: boolean | null }>
    openAccessibility(): Promise<void>
    /** A live call hears the speech already, so a hold during one never runs a command. Can only block. */
    callActive(active: boolean): Promise<void>
  }
  /** Dictate anywhere. Insertion happens in the main process; no text or insert call crosses to the renderer. */
  dictation?: {
    getSettings(): Promise<DictationPrefs>
    setSettings(patch: Partial<DictationPrefs>): Promise<{ ok: true; settings: DictationPrefs } | { ok: false; error: string; settings: DictationPrefs }>
    openAccessibility(): Promise<void>
  }
  /** Ask the main process to re-read which plugins are enabled. */
  pluginsRefresh?(): Promise<void>
  /** SnapShots: capture another app's frontmost window into the active draft. Desktop only. */
  snapShot?: {
    getSettings(): Promise<SnapShotSettings>
    setSettings(patch: Partial<SnapShotSettings>): Promise<{ ok: true; settings: SnapShotSettings } | { ok: false; error: string; settings: SnapShotSettings }>
    /** Capture now, as the shortcut does. */
    capture(): Promise<SnapShotResult>
    /** Which grants are held (macOS; true elsewhere). */
    permissions(): Promise<{ screen: boolean; accessibility: boolean }>
    onCapture(cb: (c: SnapShotCapture) => void): () => void
    /** A shortcut press that could not capture (permission, no window). */
    onError(cb: (message: string) => void): () => void
  }
  /** Global shortcuts: the quick-entry window and its shortcut. */
  shortcuts: {
    getQuick(): Promise<string>
    /** Validates the accelerator; it is registered globally and rejected when in use. */
    setQuick(accel: string): Promise<{ ok: boolean; error?: string; shortcut: string }>
    quickEntry: { hide(): Promise<void>; openMain(agentId: string): Promise<void>; resize(height: number): Promise<void> }
  }
}


// ---- v3: plugins (P1-P3) ----
// ---- capability slots ----
export const SLOT_IDS = ['sandbox', 'browser', 'memory', 'search', 'transcriber', 'notify', 'credential-store', 'retrieval', 'local-exec', 'browser-logins', 'secure-approval', 'audio-capture', 'local-runtime'] as const
export type SlotId = (typeof SLOT_IDS)[number]
/** Where a slot's implementation runs: the server, the owner's machine (daemon), or the client in use. */
export type Side = 'server' | 'agent' | 'client'
export type Platform = 'darwin' | 'win32' | 'linux' | 'web' | 'telegram' | 'ios'
export const PLATFORMS: readonly Platform[] = ['darwin', 'win32', 'linux', 'web', 'telegram', 'ios']
export interface CapabilitySlot {
  id: SlotId; label: string; side: Side; default: string | 'auto'
  /** One choice for the whole app: no per-Bot override. */
  appWide?: boolean
  /** The setting. */
  global: string | 'auto'
  /** What `auto` (or the setting) resolves to for this request's client and the online daemons; absent = not available. */
  resolved?: string
  /** "Not available on this platform", "Choose one in Settings › Plugins". */
  reason?: string
  /** agentId -> provider id */
  overrides: Record<string, string>
  providers: { id: string; label: string; description?: string; pluginId: string; platforms?: Platform[]; available: boolean; state: PluginState; error?: string; hint?: string }[]
}
/** The track surface the capture contract needs; a browser MediaStreamTrack satisfies it. */
export interface CaptureTrack { readonly readyState: 'live' | 'ended'; stop(): void }
/** Client-side audio capture (the `audio-capture` slot runs in the renderer). */
export interface AudioCapture {
  probe(): Promise<'available' | 'unavailable'>
  start(o: { micDeviceId?: string }): Promise<{ me: CaptureTrack; them?: CaptureTrack }>
  stop(): Promise<void>
}

export type PluginState = 'enabled' | 'available' | 'needs_connection' | 'error' | 'needs_review'
export type AppKind = 'builtin' | 'account' | 'mcp'
/** How the owner connects an app that needs it (AppRow.connect). */
export type ConnectVia =
  | { kind: 'oauth' } // sign in through the browser (signIn(row.id))
  | { kind: 'mcp' } // ConnectMcpDialog (URL / bearer)
  | { kind: 'open'; target: string; label?: string } // a navigate() target (e.g. 'settings:connections'), or 'app' = this app's own page
export interface SkillRef { name: string }
/** The serializable part of a plugin manifest (tools are names here). */
export interface PluginManifestDto {
  id: string
  name: string
  icon: string
  /** Site of the service behind it: the Apps page shows that domain's favicon when there is no bundled mark. */
  homepage?: string
  version: string
  /** <= 100 chars, shown only in the catalog. */
  description: string
  tools: string[]
  hot: string[]
  outbound: string[]
  /** Events this plugin can wake routines with. */
  triggers?: TriggerDef[]
  skills?: SkillRef[]
  connection?: { provider: 'google' | 'mcp'; scopes?: string[] }
  /** Derived from `connection` by the registry. */
  kind?: AppKind
  /** Not an app card (a host for routes and storage, or not Bot-facing). */
  hidden?: boolean
  /** An external service the owner connects, listed under Apps although it is built in (Claude Code). */
  app?: boolean
  defaultEnabled: boolean
  /** Slots this plugin implements / uses (no implementations here). */
  provides?: { slot: SlotId; id: string; label: string }[]
  consumes?: SlotId[]
  requires?: 'box' | 'mac'
  /** `core`: cannot be turned off. */
  alwaysOn?: boolean
  /** The plugin that owns this one (e.g. `pkg:acme` for an MCP server a package declared). */
  source?: string
  /** The integrations catalog id this app is a connection (or a not-yet-connected placeholder) of. Plain data. */
  integration?: string
  /** Plugin-owned settings the generic Settings renderer draws (values live under `settings.plugins[id]`). */
  settings?: SettingsSchema
}
/** One row of `GET /api/plugins?agentId=` (state is relative to that Bot; default the main Bot). */
export interface PluginInfo extends PluginManifestDto {
  state: PluginState
  error?: string
}
export const CORE_PLUGIN = 'core'

/** `GET /api/apps`: one row per plugin, for the Apps page. */
export interface AppTool { name: string; description: string; outbound: boolean; policy: ToolPolicy; /** Label of the provider this extra tool comes from (a consumer's active engine). */ engine?: string; /** What the tool does, for grouping: read, write, send, or delete (Ask or Block only). Derived by the server. */ class?: 'read' | 'write' | 'send' | 'delete' }
export interface AppRow {
  id: string
  name: string
  icon: string
  homepage?: string
  /** Integrations catalog id, present on a catalog connection or its placeholder. */
  integration?: string
  description: string
  kind: AppKind
  state: 'ready' | 'needs_connection' | 'error' | 'needs_review'
  error?: string
  /** Setup the owner must do first (shown instead of Connect). */
  hint?: string
  /** Built in but presented as an app (Claude Code). */
  app?: boolean
  /** Present while state is needs_connection and the app is on: how to connect it. */
  connect?: ConnectVia
  account?: { label: string }
  /** Catalog connections: false when the service did not answer at the last connect ("Cannot reach <Name>"); true or absent otherwise (unknown counts as reachable). */
  reachable?: boolean
  reachClass?: 'network' | 'timeout' | '5xx'
  /** Agent ids that have this plugin enabled. */
  usedBy: string[]
  tools: AppTool[]
  /** Consumer rows: which provider runs each slot this app uses. provider '' + label 'Not available' = nothing resolves. */
  engines?: { slot: SlotId; provider: string; label: string }[]
  alwaysOn?: boolean
  /** Folded into Core: always on, listed under the Core card. */
  partOfCore?: boolean
  /** A connection: every Bot gets it unless the owner turned it off for one (`Agent.pluginsOff`). */
  everyBot?: boolean
  /** On for a newly created Bot (absent on always-on rows). */
  defaultOn?: boolean
  /** Listed under this section of the Core card instead of having a card of its own (always-on `partOfCore` rows and rows that keep a per-Bot switch). */
  coreSection?: string
  /** Core row only: everything Core includes, grouped by `section` in display order. `optional` ones keep a per-Bot switch (`usedBy`, `defaultOn`); the rest are always on. */
  includes?: { id: string; name: string; description: string; state: AppRow['state']; section: string; optional?: boolean; defaultOn?: boolean; usedBy?: string[]; enabledGlobally?: boolean }[]
  version: string
  /** False = the owner turned it off in Settings > Plugins: no Bot gets it. */
  enabledGlobally: boolean
  /** Owning plugin (`pkg:<id>`) for package-declared MCP servers. */
  source?: string
  /** MCP server that still needs its first connection (and maybe a bearer token). */
  connectFirst?: { auth: 'none' | 'bearer' | 'header'; /** `header`: the request header the value goes in. */ header?: string }
  /** Present on `GET /api/plugins/manage` rows of installed packages. */
  package?: PackageInfo
}
/** How a recommended connection starts: an app's own connect flow, a Settings page, or the Add MCP dialog pre-filled (remote URL or local command). */
export type RecommendedHow =
  | { kind: 'app'; pluginId: string }
  | { kind: 'navigate'; target: string; label: string }
  | { kind: 'mcp'; url: string; note?: string }
  | { kind: 'local'; command: string; args: string[]; envNames: string[]; note?: string }
/** One suggestion in Settings > Connections (`GET /api/recommended`). `available: false` carries a plain `reason`. */
export interface RecommendedItem { id: string; name: string; benefit: string; homepage?: string; icon: string; how: RecommendedHow; available: boolean; reason?: string; relevant?: boolean }
export interface RecommendedResponse { items: RecommendedItem[]; /** Items the owner hid that would otherwise show. */ hidden: number }
/** One service in the integrations catalog (`GET /api/integrations`). `needs` entries are listed with their `blocker`, never offered. Owner-only fields are absent for a paired device; no token, secret, query or stored server id is ever in it. */
export interface IntegrationItem {
  id: string
  name: string
  description: string
  category: string
  icon: string
  homepage: string
  status: 'verified' | 'unverified'
  needs?: 'vendor-app' | 'vendor-listing' | 'tenant-admin' | 'preview'
  blocker?: string
  state: 'available' | 'connected' | 'needs'
  /** Owner only: where it connects (host and path, no query). */
  server?: { host: string; path: string; variants?: { id: string; name: string; path: string }[] }
  /** Owner only. */
  auth?: { kind: 'none' | 'oauth'; client?: 'dcr' | 'cimd' | 'byo' | 'public'; scopes?: string[] }
  /** Owner only: fixed loopback ports the sign-in must listen on (pass them to `oauthListen`). */
  redirectPorts?: number[]
  /** Owner only: the scopes granted at the last sign-in. */
  grantedScopes?: string[]
  /** Owner only: a bring-your-own-app entry (the owner enters a client ID and secret; the manifest route has the app manifest). */
  byo?: boolean
  /** Owner only. */
  tools?: { riskyCount: number; readsCount: number }
  /** Owner only. */
  docs?: string
}
export interface IntegrationsResponse { items: IntegrationItem[] }
export interface PackageInfo { origin: PackageOrigin; sha256: string; installedAt: number; needsReview?: boolean; signed: boolean }
export interface PackageOrigin { kind: 'url' | 'catalog' | 'local'; value: string }
/** What the review dialog shows for a staged package (all text; nothing installed yet). */
export interface PackagePreview {
  id: string
  name: string
  version: string
  description: string
  icon: string
  author?: string
  homepage?: string
  sha256: string
  /** `claude-code` = mapped from `.claude-plugin/plugin.json`. */
  format: 'boathouse' | 'claude-code'
  signature: { state: 'signed' | 'unsigned' | 'invalid'; keyId?: string; reason?: string }
  /** Parts of a Claude Code plugin that are not loaded, and why. */
  skipped: { path: string; reason: string }[]
  guide?: string
  skills: { name: string; description: string; body: string; files: string[] }[]
  mcp: { id: string; name: string; url: string; auth: 'none' | 'bearer' | 'header'; authHeader?: string }[]
  hooks?: { event: string; server: string; tool: string }[]
  files: { path: string; size: number }[]
}
export interface PackageDiff {
  added: string[]
  removed: string[]
  changed: { path: string; patch: string }[]
  version?: { from: string; to: string }
  guideChanged: boolean
  skills: { added: string[]; removed: string[] }
  mcp: { added: { id: string; url: string }[]; removed: { id: string; url: string }[]; changed: { id: string; from: string; to: string }[] }
}
/** `POST /api/pkgs/stage` and `/api/pkgs/:id/check`. `token` is absent when `upToDate`. */
export interface StageResponse {
  token?: string
  preview: PackagePreview
  update?: { upToDate: boolean; installedVersion: string; diff?: PackageDiff }
}
export interface CatalogEntry { id: string; name: string; version: string; description: string; icon?: string; url: string; sha256: string; homepage?: string }
export interface CatalogResponse { repo: string; entries: CatalogEntry[]; fetchedAt: number }
/** What the desktop's package picker returns (the server may not see this disk). */
export type PickedPackage = { kind: 'folder'; name: string; files: Record<string, string> } | { kind: 'zip'; name: string; data: Uint8Array }
/** Body and reply of `POST /api/apps/:id/connect` are plugin-defined (`{step, ...}`). */
export type ConnectStep = { step?: string; [k: string]: unknown }

// ---- v3: plan (L5) ----
export type PlanStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled' | 'failed'
/** Derived view. `waiting` is pending on unfinished dependencies. `blocked` is pending for some other reason. `ready` is pending and runnable. The rest match `status`. */
export type PlanState = 'waiting' | 'blocked' | 'ready' | 'in_progress' | 'completed' | 'failed' | 'cancelled'
export interface PlanItem {
  content: string
  status: PlanStatus
  /** Stable id. The server assigns s1, s2, ... when the model omits it. */
  id?: string
  /** Ids that must be completed first. When no item sets this, the list is a chain. */
  dependsOn?: string[]
  /** What a finished step produced. */
  result?: string
  /** Why a failed or blocked item is not running. */
  reason?: string
  /** Upstream id that caused a cascade failure. */
  blockedBy?: string
  /** The owner skipped this step before it started (status `cancelled`); Restore brings it back. */
  skipped?: boolean
  /** The owner changed this step's text before it started. */
  edited?: boolean
  /** Server-computed. Absent on older cards. */
  state?: PlanState
}

// ---- v3: skills (K) ----
export type SkillStatus = 'ok' | 'changed'
export interface Skill {
  name: string
  description: string
  allowedTools?: string[]
  files: string[]
  /** SHA-256 over the folder, pinned at install. `changed` = the folder no longer matches: disabled until reviewed. */
  hash: string
  status: SkillStatus
  /** `pkg:<id>` = installed by a plugin package (managed there). */
  source: 'folder' | 'claude' | 'agent' | 'builtin' | `pkg:${string}`
  installedAt: number
}
/** `GET /api/skills/:name`: full text for review. */
export interface SkillDetail extends Skill { body: string }
export interface SkillCandidate { name: string; description?: string; valid: boolean; reason?: string; installed: boolean }
export interface InstallSkillRequest { path: string; replace?: boolean }
export interface ImportClaudeSkillsRequest { names?: string[]; replace?: boolean }

// ---- v3: suggestions (S) ----
export type SuggestionKind = 'integration' | 'agent' | 'group_chat' | 'crew' | 'skill' | 'routine' | 'profile'
export type SuggestionStatus = 'open' | 'accepted' | 'dismissed'
export type SuggestionPayload =
  | { kind: 'integration'; pluginId: string }
  | { kind: 'agent'; name: string; instructions: string; color?: string; plugins?: string[] }
  /** memberIds: existing Bot ids, or "new:<name>" naming an agent suggestion from the same Bot. */
  | { kind: 'group_chat'; name: string; memberIds: string[] } // the pre-crew name of 'crew', still read
  | { kind: 'crew'; name: string; memberIds: string[] }
  | { kind: 'skill'; name: string; description: string; body: string }
  /** `at` (ms): runs once, at that time; `cron` is then ''. */
  | { kind: 'routine'; name: string; prompt: string; cron: string; at?: number }
  | { kind: 'profile'; text: string }
export interface Suggestion {
  id: string
  /** The Bot that made the suggestion. */
  agentId: string
  /** Transcript the card lives in (the Bot, or a crew thread). */
  transcriptAgentId: string
  entryId: string
  kind: SuggestionKind
  /** Dedupe key: same kind + key is ignored. */
  key: string
  payload: SuggestionPayload
  title: string
  reason: string
  status: SuggestionStatus
  createdAt: number
  resolvedAt?: number
  /** What accepting created, e.g. `{agentId}` or `{pluginId, state}`. */
  result?: Record<string, unknown>
}
export const MAX_OPEN_SUGGESTIONS = 2

/** The one thing text surfaces (iMessage, Telegram, voice, notifications) call: a widget reads as its fallback. */
export const entryText = (e: Entry): string | undefined => (e.body.kind === 'widget' ? e.body.fallback : 'text' in e.body && typeof e.body.text === 'string' ? e.body.text : undefined)

const WIDGET_HOSTS = new Set(['mail.google.com', 'calendar.google.com', 'docs.google.com', 'drive.google.com'])
/** The only links a widget may open: https on the Google web apps. */
export function isWidgetUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && WIDGET_HOSTS.has(u.hostname) && !u.username && !u.password
  } catch { return false }
}

export * from './botid.js'
export * from './shortcuts.js'
export * from './themes.js'
export * from './customThemes.js'
export * from './avatar.js'
export * from './botfile.js'
export * from './archetypes.js'
export * from './noreply/noReply.js'
export * from './where/where.js'
export * from './display.js'
export * from './browserTab.js'
export * from './plugin.js'
export * from './codeImport.js'
export * from './codeChecklist.js'
export * from './library.js'
export * from './missions.js'

// ---- meetings (plugins/meetings) ----
export type MeetingState = 'recording' | 'processing' | 'ended' | 'failed'
/** `audio-capture` slot provider ids (capability-slots spec). `none` = mic only. */
export type CaptureProviderId = 'sck' | 'loopback' | 'pipewire' | 'device' | 'mic'
export type ThemTrack = Exclude<CaptureProviderId, 'mic'> | 'none'
export interface Meeting {
  id: string
  agentId: string
  title: string
  calendarEventId?: string
  attendees?: string[]
  state: MeetingState
  startedAt: number
  endedAt?: number
  notes: string
  tracks: { me: true; them: ThemTrack }
  fileId?: string
  error?: string
  /** Chunks still being transcribed (GET one meeting and POST end only; the local engine can lag a long recording). */
  pending?: number
  /** The last expanded notes (markdown) and when they were made. */
  expanded?: string
  expandedAt?: number
}
/** `speaker` is a `MeetingSpeaker` id (`them` track only); `t1` is the end in ms when the engine gave timestamps. */
export interface MeetingSegment { id: string; meetingId: string; track: 'me' | 'them'; seq: number; t0: number; text: string; speaker?: string; t1?: number }
/** A voice remembered across meetings. `print` is the voiceprint (server-internal; stripped from API responses). */
export interface MeetingSpeaker { id: string; name: string; print: number[]; meetings: number; updatedAt: number }
/** One passage of the owner's documents that matches a query. */
export interface RetrievalHit { source: 'file' | string; title: string; snippet: string; score: number; /** Good enough for an unprompted live hint. */ strong?: boolean; fileId?: string; agentId?: string; path?: string; line?: number }
/** A live answer: documents that match a question heard in a meeting. */
export interface MeetingHint { id: string; meetingId: string; segmentId: string; t0: number; query: string; hits: RetrievalHit[]; createdAt: number }
/** Server-side meeting settings. Notes and live answers run on the Background model. */
export interface MeetingPrefs {
  summary: boolean
  liveExpand: boolean
  liveAnswers: boolean
  diarize: boolean
  /** Answer questions heard in the meeting in the overlay without a keypress. */
  autoAnswer: boolean
  /** Pause (ms) after the other side stops talking before the overlay chunk is cut: lower = faster answers, more mid-sentence cuts. */
  fastSilenceMs: number
  /** Second look at a heard question before the overlay answers it. 'local': embedding check on this Mac (also catches indirect asks); 'openai': asks the Background model. */
  questionCheck: 'off' | 'local' | 'openai'
}
export const DEFAULT_MEETING_PREFS: MeetingPrefs = { summary: true, liveExpand: true, liveAnswers: true, diarize: true, autoAnswer: true, fastSilenceMs: 700, questionCheck: 'local' }
const QUESTION_START = /^(who|what|when|where|why|how|which|do we|did we|can we|could we|should we|what about|remind me|any update)\b/i
/** Does this transcript line sound like a question? */
export const looksLikeQuestion = (text: string): boolean => text.includes('?') || QUESTION_START.test(text.trim())
export type MeetingAssistKind = 'question' | 'say' | 'screen'
/** Stream events of an overlay assist answer. */
export type MeetingAssistEvent = { sources: { title: string; fileId?: string }[] } | { t: string } | { done: true; model: string } | { error: string } | { veto: true }
/** One suggestion card on the live meeting screen. `source` is a short line such as "From Memory: Pricing" or "From the conversation". */
export type MeetingSuggestionKind = 'answer' | 'ask' | 'remind'
export interface MeetingSuggestion { id: string; kind: MeetingSuggestionKind; text: string; source: string; at: number }
export type MeetingNoteTag = 'Open' | 'Done' | 'Risk' | 'Action'
export interface MeetingNoteBullet { tag: MeetingNoteTag; text: string }
/** POST /api/meetings/:id/live: the running suggestions and notes. `limited`: served from the last call because the rate limit held back a new one. */
export interface MeetingLive { suggestions: MeetingSuggestion[]; notes: MeetingNoteBullet[]; at: number; limited?: boolean }
/** GET /api/meetings/:id/notes-view: the end-of-meeting notes, split into the sections the notes screen shows. */
export interface MeetingNotesView {
  summary: string
  decisions: string[]
  actions: { text: string; owner?: string; due?: string; done: boolean }[]
  questions: string[]
  fileId: string
}
/** `data` of the `meetings.card` widget. */
export interface MeetingCardData { meetingId: string; title: string; state: 'live' | 'processing' | 'ended' | 'failed'; startedAt: number; endedAt?: number; hasThem: boolean; fileId?: string }

// ---- claude code (plugins/claude-code) ----
/** A named shell command of a project (`.tabs/project.json`, `t3.json`, or written by the owner in Settings). */
export const CODE_ACTION_ICONS = ['play', 'test', 'lint', 'configure', 'build', 'debug'] as const
export interface CodeProjectAction { id: string; name: string; command: string; icon?: (typeof CODE_ACTION_ICONS)[number]; runOnWorktreeCreate?: boolean; runOnSettle?: boolean; autoOpenPreview?: boolean; async?: boolean; previewUrl?: string; stopOnSettle?: boolean }
export interface CodeRepo { /** The owner's own actions from Settings; one with the id of a project-file action replaces it. */ actions?: CodeProjectAction[]; id: string; path: string; label: string; base: string; /** 'none' = a plain folder, not a git work tree: works in place, no branches, worktrees, checkpoints or pull requests. Missing = 'git' (every record from before plain folders). */ vcs?: 'git' | 'none'; /** The computer the folder is on (a bridge machine id, or CODE_LOCAL_MACHINE for the server's own). Missing = the server's own. */ machineId?: string; mergeInto?: string; qa?: string
  /** 'ask' (default): every edit asks. 'edits': file edits inside the task's own worktree run without a card (UI: "Auto-approve file edits in the task worktree"). Shell, web and MCP always behave as in 'ask'. */
  permissionMode?: 'ask' | 'edits'
  /** Where this repo's task worktrees go when `CodeConfig.worktreeLocation` is 'perRepo': an absolute folder. */
  worktreeDir?: string
  /** For a self-hosted git host the remote's name cannot identify. Absent = pick by the remote's host (unknown hosts act as GitHub). */
  forge?: CodeForge
  /** Run the repo's git hooks on the owner's Commit and Push buttons in the coding tab. Default off: a hook a worker wrote would run with the owner's session. */
  gitHooks?: boolean
  /** The owner trusts this project: a session they start in it defaults to Act on its own (sending as you, payments and saved secrets still ask). Default off. */
  trusted?: boolean
  /** Cleanup rules for this repo only: 'off' or its own rules. Missing = follow `CodeConfig.cleanup`. */
  cleanup?: 'off' | CodeCleanupRules
  /** Folders a new worktree checks out (sparse checkout, cone mode); repo-relative. Missing or empty = everything. */
  sparsePaths?: string[]
  /** Run the project file's (.tabs/project.json) setup and settle actions by themselves for sessions the owner starts. Default off: the file is repo content. */
  projectScripts?: boolean
  /** SHA-256 of each automatic action's command the owner approved (turning project scripts on, or "Approve changed commands" in Settings > Projects). An automatic run skips an action whose command is not pinned; missing = none pinned (fail closed). Set by the server only. */
  projectScriptHashes?: string[]
  /** SHA-256 of the exact `worktreeLayout.create` / `remove` command strings of .tabs/project.json the owner approved on this computer (wtlayout.ts). A changed string no longer matches, so it asks again. */
  layoutApproved?: { create?: string; remove?: string }
  /** Multi-repository projects (multirepo.ts): extra folders the owner tracks for this project on this computer (up to CODE_TRACKED_FOLDERS_MAX). Each is a repository or a folder of them; removing one never deletes files. */
  folders?: string[]
  /** Project settings (Settings > Projects): how the project looks in lists and pickers. Colour is one of PROJECT_COLORS; icon is an emoji or a name from PROJECT_ICONS; iconImage is a path inside the folder. Absent = a monogram, or the folder's own favicon. */
  color?: string; icon?: string; iconImage?: string
  /** Pinned projects sort first in pickers; archived ones leave the pickers (their sessions stay). */
  pinned?: boolean; archived?: boolean
  /** Overrides Settings > Group checkouts for this project (SIDEBAR_GROUPINGS). */
  grouping?: 'repository' | 'path' | 'separate'
  /** GitHub: the gh login this repo's pull request work and its sessions' `gh` act as (several GitHub accounts). The token is read from gh at each use and never stored. Absent = the owner-wide login for the repo's owner, else the active one. */
  ghUser?: string
  /** Per-project overrides of the all-projects settings (projectDefaults.ts). */
  defaults?: import('./projectDefaults.js').CodeProjectDefaults }
/** One repository a project covers: found inside the project folder, or reached through a tracked folder. `name` is unique within the project and is the folder it gets in a task folder. */
export interface CodeProjectRepo { name: string; path: string; /** Found inside the project folder (else it came from a tracked folder). */ inside: boolean; /** The project folder's own repository. */ primary?: true; /** No commit yet: cannot get a worktree. */ empty?: true; /** Named in `ignoreRepositories` of the project file. */ ignored?: true; /** Selected for a new worktree thread unless the owner changes it. */ selected: boolean }
export interface CodeProjectRepos { repos: CodeProjectRepo[]; folders: string[]; /** A project with this many repositories or fewer selects them all by default. */ max: number }
/** One repository of a task folder: the source checkout and the worktree of it on the session's branch. */
export interface CodeTaskRepo { name: string; path: string; cwd: string; branch: string; base?: string; /** Only for the project's own repository when it is a git folder. */ primary?: true; ship?: CodeShip; result?: CodeResult }
export const CODE_TRACKED_FOLDERS_MAX = 128
/** One repository of a session as its Git view lists it; `git` is the route that commits, pushes and opens its pull request. */
export interface CodeSessionRepo { name: string; cwd: string; branch?: string; primary?: true; submodule?: true; git: string }
export interface CodeSessionRepos { repos: CodeSessionRepo[]; available: CodeProjectRepo[]; taskFolder: string | null }
export interface CodeScanCandidate { name: string; path: string; source: 'code-workspace' | 'child' | 'folder' }
export const CODE_TASK_REPOS_DEFAULT_MAX = 8
/** What a project file's `worktreeLayout` asks and whether the owner approved those exact strings (Settings > Projects). */
/** The project file's automatic actions (run by themselves when "project scripts" is on) and whether each exact command is pinned. */
export interface CodeScriptsView { automatic: { name: string; command: string; approved: boolean }[] }
export interface CodeLayoutView { create?: { command: string; approved: boolean }; remove?: { command: string; approved: boolean } }
/** The 18 project colours (a name each, so the Settings page uses a select) and the icons a project may use besides an emoji. */
export const PROJECT_COLORS = ['red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose', 'slate'] as const
export const PROJECT_ICONS = ['folder', 'code', 'globe', 'cube', 'branch', 'bell', 'check', 'pin'] as const
/** A named, coloured group of coding sessions: across projects and computers. */
export interface CodeGroup { id: string; name: string; color: string; createdAt: number; pinnedAt?: number }
/** How the Sessions list groups project folders: checkouts of one repository as one project, by folder path, or never merged. */
export const SIDEBAR_GROUPINGS = ['repository', 'path', 'separate'] as const
/** Worktree cleanup rules (wtcleanup.ts). A worktree goes when ANY rule matches and nothing can be lost: never one a live or shared session holds, never one with unpushed commits. */
export interface CodeCleanupRules {
  enabled: boolean
  /** Days since the session last did anything. */
  inactiveDays?: number
  /** Days since the session was settled (marked done). */
  settledDays?: number
  /** When its pull request is merged. */
  onMerged?: boolean
  /** When the branch has no commits of its own and the folder is clean. */
  noCommits?: boolean
  /** What stops a removal: 'uncommitted' (default) = any change or new file git sees; 'files' = also ignored files such as node_modules; 'tracked' = only edited tracked files, so new untracked files are deleted with the folder. */
  keep?: 'uncommitted' | 'files' | 'tracked'
}
/** One run of the cleanup (also GET /api/claude-code/cleanup/report): what went, what stayed and why, what no session owns. */
export interface CodeCleanupReport { at: number; dryRun: boolean; removed: { id: string; title: string; path: string; rule: string; bytes?: number }[]; kept: { id: string; title: string; path: string; why: string }[]; orphaned: { path: string; branch?: string }[]; failed: { id?: string; path: string; why: string }[]; files: { captures: number; logs: number }; bytes: number }
export interface CodePermissions {
  /** 'ask': everything except reads inside the session folder asks the owner. 'auto': reads and file edits inside the session folder run; shell, web and anything else ask. 'allowed': reads inside the folder plus the listed tools run; the rest ask. */
  mode: 'ask' | 'auto' | 'allowed'
  /** For 'allowed': SDK tool names (Edit, WebFetch, mcp__x__y) or shell command prefixes (git, gh, pnpm test). */
  allowedTools: string[]
  /** Ignored since E16 (kept so stored configs parse): only the Bot's own Skip waives prompts. */
  skipPermissions: boolean
  /** Live (terminal) sessions: the agent approves routine tool calls through a PreToolUse hook and escalates only real decisions. Off = every prompt goes to the owner. */
  agentDecides: boolean
}
export const DEFAULT_CODE_PERMISSIONS: CodePermissions = { mode: 'auto', allowedTools: [], skipPermissions: false, agentDecides: true }
export interface CodeConfig {
  repos: CodeRepo[]
  /** GitHub: which gh login acts for a repository owner (lower-case owner -> login). A repo's own `ghUser` wins. */
  ghOwners?: Record<string, string>
  /** Source-control providers switched off ("offer when adding or publishing"). */
  forgesOff?: CodeForge[]
  /** Where scratch sessions get their folders (absolute; never inside the data root or a secret folder). Default ~/boathouse-scratch. */
  scratchRoot?: string
  /** 'cli' (default): the owner's logged-in Claude CLI (subscription), no key passed. 'apiKey': Tabs' Anthropic key. */
  auth: 'apiKey' | 'cli'
  model?: string
  /** Absolute path to the claude CLI; empty = auto-detect. */
  cliPath?: string
  defaultAgentId?: string
  permissions?: CodePermissions
  /** Run Claude Code in a live pty (tmux) the owner can watch and type into. On by default: the Bot loses turn-end detection and approval gating (see runner). Needs auth 'cli'. */
  interactive?: boolean
  /** Codex sessions load the owner's own global Codex plugins, apps, hooks and MCP servers (some control native apps on the desktop). Default off: Tabs sessions get none of them. Owner only. */
  codexGlobalSetup?: boolean
  /** Owner only (the config route, never a Bot tool): Claude Code sessions may run in bypassPermissions mode when asked. Off by default. */
  allowBypass?: boolean
  /** The permission mode new sessions the owner starts begin in. Set only by the owner's own route (routes.permdefault.ts); a config save keeps it. Unset = a trusted project runs on its own, else the last pick. */
  defaultMode?: import('./codeMode.js').CodePermissionId
  /** Worktree settings. Prefix for task branches, e.g. `boathouse/` (git ref rules). Default none. */
  branchPrefix?: string
  /** 'repo' (default): `<repo>/.claude/worktrees`. 'folder': one `worktreeFolder` for every repo. 'perRepo': each repo's `worktreeDir`. */
  worktreeLocation?: 'repo' | 'folder' | 'perRepo'
  worktreeFolder?: string
  /** Remove a finished or merged task's worktree when nothing can be lost. Default true. */
  autoCleanup?: boolean
  /** Deleting a session whose worktree nothing else uses: 'ask' (the delete dialog offers it, ticked) or 'always' or 'never' remove it or not without asking. Plain remove only: git keeps anything that holds work. Default 'ask'. */
  deleteWorktreeWithThread?: 'ask' | 'always' | 'never'
  /** Automatic worktree cleanup rules (off until `enabled`): runs at startup, on a change and hourly. A repo's own `cleanup` overrides it. */
  cleanup?: CodeCleanupRules
  /** Days to keep browser captures and rotated logs; 0 or missing = keep. */
  captureRetentionDays?: number
  logRetentionDays?: number
  /** Clone into `<projects root>/<host>/<owner>/<repo>` instead of `<projects root>/<repo>` ("Clone into host folders"). Default off. */
  cloneHostFolders?: boolean
  /** Fast-forward a clean, idle checkout with no commits of its own when its branch is behind origin (checked after each background fetch). Default off. */
  autoPull?: boolean
  /** Where a session starts when nobody said (all projects; a project's own default wins). Missing = the engine's own default. */
  workspace?: 'new' | 'current'
  /** Minutes between background fetches of each open session's folder (so "behind" stays fresh): 1, 5 (default), 15, 30, 60, or 0 for never. */
  fetchMinutes?: number
  /** Seconds between those fetches (the Git fetch interval, default 30; 0 = never). Wins over `fetchMinutes`, which an older build wrote. */
  fetchSeconds?: number
  /** How Tabs words a commit message and PR text it writes: 'repo' (default) follows the repo's recent commits, 'conventional' uses Conventional Commits. */
  commitStyle?: 'repo' | 'conventional'
  /** Extra writing instructions for those messages (max 500 characters). */
  commitNotes?: string
  /** Use the repo's pull request template when writing PR text. Default on. */
  followPrTemplate?: boolean
  /** Strip recognised agent co-author and "generated by" lines from the message of a GitHub squash commit made from the Pull requests page. Default off. */
  removeAgentCredits?: boolean
  /** What `git submodule update --init` does in a new task worktree: 'recursive' (default), 'top' level only, or 'skip'. */
  worktreeSubmodules?: 'recursive' | 'top' | 'skip'
  /** Labs, default off. macOS only: a new task worktree is filled by an APFS copy-on-write copy of a cached checkout of the base commit instead of a full checkout. Falls back to the normal checkout across drives, for sparse checkouts, submodules and LFS repos. */
  fastWorktree?: boolean
  /** The model that writes commit messages and PR text, `<provider>:<id>`. Default: the background model. */
  writerModel?: string
  /** The model that writes the review guide narrative, `<provider>:<id>`. Default: the background model. */
  reviewModel?: string
  /** Extra instructions for the review guide (max 500 characters). */
  reviewNotes?: string
  /** How a new task branch is named: 'static' (default) prefix + title, 'semantic' the background model adds feat/ or fix/, 'custom' it names the branch by `branchNotes`. */
  branchNaming?: 'static' | 'semantic' | 'custom'
  /** Naming instructions for 'custom' (max 500 characters). */
  branchNotes?: string
  /** More Claude Code deny rules (rule syntax, e.g. `Bash(rm -rf *)`), added to Tabs's fixed list on every session. */
  denyRules?: string[]
}
/** What a session is blocked on: an approval card (`approvalId`), a question card or a post-restart resume card (`entryId`). */
export interface CodeWaiting { approvalId?: string; entryId?: string; kind?: 'approval' | 'question' | 'resume'; title: string; toolName?: string; /** Capped input summary, kept so a restart can re-ask. */ detail?: string; /** The raw command or change as the worker gave it, without the derived `In <dir>` and `Steps:` lines that `detail` adds. The approve rule runs on this. */ command?: string; /** The server cut `command` (or `detail` when there is no `command`): its cap, as opposed to worker text that merely looks cut. */ detailCut?: true; /** Hash of tool + input, so approving the post-restart resume card can allow the retried identical call. */ key?: string; /** The approval card offers "Always allow for this session". */ canAlways?: boolean; /** The SDK call that raised this ask (ExitPlanMode): the tab shows that event's text, not the newest. */ toolUseId?: string }
export const CODE_SESSION_STATES = ['queued', 'running', 'waiting', 'idle', 'stopped', 'failed'] as const
export type CodeSessionState = (typeof CODE_SESSION_STATES)[number]
/** The task's stored phase (plugins/claude-code/phase.ts derives it; `state` stays the process state). */
export const CODE_PHASES = ['running', 'needs_you', 'ready', 'no_changes', 'failed', 'stopped', 'done'] as const
export type CodePhase = (typeof CODE_PHASES)[number]
/** What the server measured at the end of a turn (git and gh), plus the worker's claim in `message`. Never the worker's word for facts. */
export interface CodeResult {
  at: number
  /** The worker's full final message (cap 100,000 chars, with an explicit cut marker). This is its claim. */
  message?: string
  branch?: string
  /** Base recorded at start. `baseStale` = the fetch failed (offline) and a local ref was used. */
  base?: string
  baseSha?: string
  baseStale?: boolean
  commitsAhead?: number
  /** Plain folder: what the last turn did to the files (a before/after listing, not git). `files` then lists up to 50 as A/M/D with 0 lines. */
  plain?: { added: number; changed: number; deleted: number; /** the listing hit its cap, so counts are lower bounds */ capped?: boolean }
  filesChanged?: number
  insertions?: number
  deletions?: number
  /** First 30. */
  files?: { path: string; status: string; add: number; del: number }[]
  dirty?: boolean
  /** origin/<branch> exists and contains HEAD. */
  pushed?: boolean
  ship?: { mode: 'pr' | 'branch'; why?: string }
  /** Parsed from the message (github.com/<o>/<r>/pull/<n>). */
  claimedPrUrl?: string
  pr?: { url: string; number: number; state: 'open' | 'merged' | 'closed'; draft: boolean; /** 'unknown': this forge's CI state is not read (Azure DevOps, Forgejo/Gitea), which is not the same as none. */ checks: 'pending' | 'passed' | 'failed' | 'none' | 'unknown'; verifiedAt: number }
  /** Plain sentences about the PR or why there is none. */
  prNote?: string
  reviewOn?: 'pr' | 'branch' | 'local'
  /** Why a finished worktree was not removed. */
  worktreeKept?: string
  /** The last PR poll failed (network, auth): plain reason. Cleared by the next good poll; never changes the phase. */
  lastPollError?: string
  mergedLocally?: boolean
  worktreeGone?: boolean
}
/** What was possible at start, and what the owner's start approval authorised. */
export interface CodeShip { mode: 'pr' | 'branch'; why?: string; /** origin is a local folder: it has no pull requests, but the branch can still be pushed to it. */ noForge?: true; /** Absent = github (older records). */ forge?: CodeForge; base?: string; baseSha?: string; baseStale?: boolean; authorised?: boolean }
export const CODE_MERGE_STATES = ['queued', 'running', 'passed', 'failed', 'conflict', 'merged', 'pushed'] as const
import type { CodeAttachmentRef, CodeGoal, CodeLink, CodeMediaRef } from './codeSession.js'
import type { CodeMode } from './codeMode.js'
import type { SessionProfile } from './engineProfiles.js'
import type { CodeNote } from './codeNote.js'
import type { NoticeEvent } from './noticeClass.js'
import type { StageOpen } from './stageOpen.js'
import type { CodeCaps, CodeCcMode, CodeCcOptions, CodeElicit, CodeTask } from './codeClaude.js'
/** A browser page a live coding session opened (owner view only): the tab's id, whether it is a Preview or a web page, its title and its address without query or fragment. Page-controlled text. */
export interface CodePage { id: string; kind: 'web' | 'preview'; title: string; url: string }
export const CODE_NOTICE_KINDS = ['offline', 'restarting', 'crashed', 'failed', 'info'] as const
export interface CodeNotice { kind: (typeof CODE_NOTICE_KINDS)[number]; /** Plain words, already cleaned of secrets. */ text: string; /** The computer it is about (its label). */ machine?: string; at: number }
/** A pull request linked to a coding session by hand (the one Tabs opened rides `result.pr`). `watch`: poll it and wake the session's Bots on a failed check, a new comment or review, or a conflict (Settings-free, off until switched on). */
export interface CodeLinkedPr { url: string; watch?: boolean; /** Last read of the change request (set when linked and by the watch): shown in the header, the Details panel and the session list. */ number?: number; state?: 'open' | 'merged' | 'closed'; checks?: 'pending' | 'passed' | 'failed' | 'none' | 'unknown'; title?: string }
/** An issue (GitHub, GitLab, Forgejo, Azure DevOps, Linear or Jira) tracked by a coding session. `title` and `state` are the last read. */
export interface CodeLinkedIssue { url: string; tracker: 'github' | 'gitlab' | 'forgejo' | 'azure' | 'linear' | 'jira' | 'gitcafe' | 'tanstack'; scope: string; key: string; displayKey: string; title?: string; state?: 'open' | 'closed' }
/** One source-control provider for Settings: its CLI and whether it can open and read change requests from here. `problem` absent = ready. */
export interface CodeForgeStatus { kind: CodeForge; label: string; cli: string; noun: string; problem?: string; /** Watching a change request polls through this CLI (GitHub, GitLab, Azure DevOps and Forgejo; Bitbucket has no CLI). */ watch: boolean; /** CI logs and re-run through the Bot's code_pr tool (GitHub, GitLab, Azure DevOps and Forgejo). */ ci: boolean; /** Review threads, line comments and the diff through the Bot's code_pr tool (every provider but Bitbucket; unverified on GitLab, Azure DevOps and Forgejo). */ review?: boolean; /** Off = this provider is not offered when a PR is opened or a repo's host is picked. Default on. */ offer: boolean; /** GitHub only: the signed-in gh logins, to choose one per repository owner. */ accounts?: string[] }
/** The provider list for Settings plus the GitHub owners of the owner's repos (for the per-owner account choice). */
export interface CodeForgesInfo { forges: CodeForgeStatus[]; owners: string[] }
/** A setting an ACP agent reported for this session (acp-engine/options.ts): its model or thinking level. */
export interface CodeAgentOption { id: string; name: string; kind: 'model' | 'thought'; current: string; values: { id: string; label: string }[] }
export interface CodeSession {
  /** Other (ACP) agents: what can be switched mid-session. */
  agentOptions?: CodeAgentOption[]
  /** Other (ACP) agents: the slash commands and `$` skills the agent listed. */
  agentCommands?: import('./codeCommands.js').EngineCommand[]
  /** Multi-repository worktree session (taskfolder.ts): one worktree per chosen repository, all on the session branch. The project's own git repository, when it is one, is the session's cwd and not listed here. */
  taskRepos?: CodeTaskRepo[]
  /** The task folder (the parent of every repository worktree) of a multi-repository session. */
  taskFolder?: string
  /** Suspended for being stale (idle past the owner's limit): its process exited cleanly, the record and transcript stay, and the next message resumes it. */
  sleepingAt?: number
  id: string
  agentId: string
  repoId: string
  /** 'none' = the folder is not a git work tree (hide branch, worktree, PR and Git views). Missing = git. */
  vcs?: 'none'
  cwd: string
  /** The computer it runs on (bridge machine id, or CODE_LOCAL_MACHINE = the server's own). Missing on old records = the server's own. */
  machineId?: string
  /** That computer's name (its `label`), a snapshot at start, refreshed from the paired machine when the session is read. */
  machineLabel?: string
  /** Owned by another paired Tabs server (listed through it): every action goes to that server. */
  peer?: { id: string; label: string; online: boolean }
  branch?: string
  /** Pull requests linked by hand, with their watch switch. */
  linkedPrs?: CodeLinkedPr[]
  /** Issues linked to it by the owner or by the Bot's link_issue. */
  linkedIssues?: CodeLinkedIssue[]
  /** The PR Tabs opened or found for the session, dismissed from its list by the owner (the url). */
  dismissedPrs?: string[]
  title: string
  prompt: string
  model?: string
  /** The thinking effort set for it (Claude Code and Codex), once one was picked or asked for in words. */
  effort?: string
  /** Fast mode (Claude Code) or the fast service tier (Codex). */
  fast?: boolean
  /** Claude Code: every owner message goes out with "Ultrathink:" in front. */
  ultrathink?: boolean
  /** It started on the fallback model because `from`'s plan was out of usage until `until`. */
  usingFallback?: { from: string; until?: number }
  source: Initiator
  /** Who opened it. 'agent' for tools, pick-repo, and routines. 'user' only when the owner attached or opened it. Old records omit it and read as 'agent'. It does not lock input. */
  origin?: 'user' | 'agent'
  /** The permission step the owner picked when they started it from the New tab; it decides for this session in place of the Bot's and the global level (Skip on the home Bot does not override it). Missing = follows the Bot as before. */
  startMode?: CodeMode
  /** The owner picked `startMode` in the session's own Permissions menu and it asks more than Full access: it wins over the Bot's Skip permissions, whoever started the session. */
  ownerMode?: true
  /** A workflow step's session: Full access never covers it or its helpers. */
  noSkip?: true
  /** The engine that runs it. Missing = 'claude-code' (every record from before engines). */
  engine?: CodeEngineId
  /** Participant Bots (codeSession.ts codeBotsOf): missing = just the starting Bot; `[]` = an owner-started session no Bot has joined. */
  bots?: string[]
  /** Deprecated (co-input): the old who-drives field. Never read or written; old stored records may still carry it. */
  control?: unknown
  /** The pinned session goal (codeSession.ts): native on Claude Code and Codex, re-sent as context each message elsewhere. */
  goal?: CodeGoal
  /** The goal that just ended (met by the agent, or cleared), kept so the Details panel can say what happened. A new goal replaces it. */
  lastGoal?: CodeGoal
  /** The engine account (profile) it runs under; missing = the Default (the CLI's normal location). Resume uses the same one. */
  profile?: SessionProfile
  /** From the SDK init message (Codex: its thread id); what resume uses. */
  sdkSessionId?: string
  state: CodeSessionState
  /** The one current problem (computer offline, restarting, crashed, failed), shown as the tab's status line instead of transcript rows. Cleared when it clears. */
  notice?: CodeNotice
  /** A subprocess is attached (false after stop, idle close, crash or restart). */
  live: boolean
  step?: string
  /** Paths the session edited or wrote, relative to cwd (capped at 200). */
  files: string[]
  costUsd: number
  turns: number
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  lastText?: string
  waiting?: CodeWaiting
  error?: string
  createdAt: number
  startedAt?: number
  endedAt?: number
  /** Deprecated: the local merge pipeline is gone. Old records keep it so the phase migration can read merged/pushed as done. */
  merge?: { jobId: string; state: CodeMergeJob['state'] }
  /** Stored task phase, written on every save. Old records get it at boot. */
  phase?: CodePhase
  result?: CodeResult
  ship?: CodeShip
  /** The owner discarded the task. */
  discardedAt?: number
  /** The repo's 'edits' mode was on when the task started in its own worktree. */
  editsAuto?: true
  /** This session ended because it was continued on another engine in the same worktree: the new session. */
  continuedOn?: CodeLink
  /** The session this one continues (same worktree, another engine). */
  continuedFrom?: CodeLink
  /** The coding session whose own agent started this one (delegate_task): its children are the records that name it here. One level deep: a child never delegates. */
  delegatedBy?: string
  /** A JSON Schema the caller wants the worker's final message to match (typedoutput.ts). */
  outputSchema?: Record<string, unknown>
  /** Only on the owner's single-session GET: messages the server holds for it now (queued behind the turn, or while it starts). Never stored. */
  queued?: number
  /** The owner pressed Stop, or the server restarted, with messages waiting: they wait for Resume or a new message. */
  queuePaused?: boolean
  /** The turn hit a usage limit: when it goes on. `snooze` = the owner resumes it, `lifted` = that time has passed. Kept across a restart. */
  limitWait?: { at: number; snooze?: true; lifted?: true }
  /** Claude Code: how long this session's prompt cache lives after its last request. Unset = five minutes. */
  cacheTtlMs?: number
  /** Questions the agent asked without stopping (Codex): the owner answers or dismisses each; the session is not waiting on them. */
  asides?: { id: string; questions: { question: string; options: string[] }[] }[]
  /** The session this one was forked from (a new worktree), and the turn it forked at when that was a checkpoint. */
  forkedFrom?: CodeLink & { turn?: number; /** When that turn ended (ms): the source's record is read up to here (read_prior_session). */ until?: number }
  /** A side chat (sidechat.ts): the session it was asked from. It shares that session's folder, starts from its record, is hidden from the sessions list and is listed in the parent's Lineage. */
  sideOf?: CodeLink
  /** When this fork or side chat's reply was last merged back into the session it came from. */
  mergedBackAt?: number
  /** A scratch session (codeScratch.ts): `cwd` is a fresh git-init'd folder with no remote and no project; `repoId` is SCRATCH_REPO. Gone once turned into a project. */
  scratch?: true
  /** Free-text tags the owner set (threadTags.ts); the `hiddenThreadTags` setting hides sessions carrying one, with their helpers and side chats. */
  tags?: string[]
  /** Sessions list: pinned above the rest, or settled (put away; not running). Set by the owner. */
  pinnedAt?: number
  /** Where a pinned session sits among the pinned ones (0 first), set by dragging; absent = newest pin first. */
  pinOrder?: number
  /** Where an unpinned session sits in the "Custom order" sort (0 first), set by dragging; absent = newest first, ahead of dragged ones. */
  manualOrder?: number
  /** The thread group it belongs to (CodeGroup.id). */
  groupId?: string
  settledAt?: number
  /** Hidden from the lists until then (SNOOZE_FOREVER: until woken by hand). It keeps working; it wakes early when it asks for the owner, fails or gets a message. */
  snoozedUntil?: number
  /** Set when a snooze ended: the row shows a Woke pill until the owner opens it. */
  wokeAt?: number
  /** Out of the lists and search; refuses new messages (from anyone) until unarchived. */
  archivedAt?: number
  /** 'never': automatic settling skips this session. */
  autoSettle?: 'never'
  /** Unread: set when a turn finishes, fails or asks for the owner (or by Mark as unread); cleared when the owner opens the session or marks it read. Kept on the server so every device agrees. */
  unreadAt?: number
  /** The browser pages this live session has open. Only the session route's owner answer carries it; never the list, never a paired device. */
  pages?: CodePage[]
  /** What Claude Code reported it offers (models, commands, agents, MCP servers, tools): codeClaude.ts. */
  caps?: CodeCaps
  /** The Claude Code options the session was started with (flags): codeClaude.ts. */
  cc?: CodeCcOptions
  /** Claude Code's own permission mode now (from init, status messages and hook payloads). */
  ccMode?: CodeCcMode | string
  /** Runs in Claude Code's bypassPermissions mode (no approval cards). Only while the owner's `allowBypass` setting is on; the runner re-checks it at every start. */
  bypassPermissions?: true
  /** Context window use: getContextUsage() on the SDK path, the transcript's last usage in the terminal. */
  context?: { pct: number; tokens: number; max: number; /** Claude Code's own `/context` categories that hold tokens (real counts, not estimates); absent until it has reported once. */ breakdown?: { label: string; tokens: number; /** Not part of what is used: Claude Code's reserved autocompact buffer, and the free space. */ kind?: 'buffer' | 'free' }[]; /** Share of the context read from the prompt cache (Claude Code), 0-100. */ cachedPct?: number }
  /** Claude plan usage from the last rate_limit_event. */
  rateLimit?: { status: string; kind?: string; resetsAt?: number; utilization?: number }
  /** Background tasks and subagent runs Claude Code reported. */
  tasks?: CodeTask[]
  /** Claude Code's suggested next prompt (prompt_suggestion). */
  suggestion?: string
  /** An MCP server is asking the owner something (elicitation): the tab shows its card. */
  elicit?: CodeElicit
  /** The owner's own Claude Code status line, as it last printed (ANSI stripped). */
  statusLine?: string
  /** It runs (or ran) as the real `claude` TUI in a live terminal: the tab offers its Terminal view without Dev mode. */
  pty?: boolean
}
interface CodeEventBase { seq: number; at: number }
/** One message sent into a coding session, with its sender (a preview of the text). */
export interface CodeSentMessage { seq: number; at: number; from: 'owner' | 'bot' | 'system' | 'terminal' | 'imported'; botId?: string; name?: string; text: string }
export type CodeEvent = CodeEventBase &
  (
    | { kind: 'text'; text: string; /** Set when a subagent said it (see tool_use.agent/parent): the tab files it under that subagent's card, never the main thread. */ agent?: string; parent?: string; /** The model the subagent runs on (the CLI's own `message.model`), when it said. */ model?: string }
    | { kind: 'tool_use'; id: string; name: string; input: unknown; /** The subagent that made the call (its type, set by the server from the Task/Agent call that started it). Missing for the session's own calls. */ agent?: string; /** The Task/Agent call (its tool_use id) this call ran inside; with `agent`, how the tab nests it under that subagent's card. */ parent?: string; /** The subagent's model as the CLI reported it. */ model?: string }
    /** A background task ended (task_notification): settles the card of the call that started it, which already got its "launched" result. */
    | { kind: 'task_end'; toolUseId: string; status: string; summary: string }
    | { kind: 'thinking'; text: string; /** The subagent that thought (see tool_use.agent). */ agent?: string; parent?: string; model?: string }
    | { kind: 'tool_result'; toolUseId: string; tail: string; isError: boolean; /** Pictures the tool returned (a screenshot, an image read), stored with the session's attachments. */ images?: CodeAttachmentRef[]; /** The server kept only the end of the output: how many whole lines before it were left out. Structured so worker text cannot fake or hide it. */ cut?: number; /** The kept text still starts mid-line (its last line alone is longer than the cap). */ partial?: true }
    | { kind: 'result'; costUsd: number; turns: number; durationMs: number; subtype: string; /** The turn ended in an error (not our own interrupt). */ failed?: true; /** The owner stopped this turn. */ stopped?: true; /** The owner's steer cut this turn short; the steered message is next, so it is not an end of the queue. */ steered?: true }
    | { kind: 'status'; state: CodeSessionState }
    /** The agent deliberately sent the owner files (its `send_to_owner` tool): images, video, audio, PDFs and other files, with an optional caption (the agent's words, shown as text). */
    | { kind: 'media'; items: CodeMediaRef[]; caption?: string }
    /** An MCP App view the session's own MCP server linked to a tool call (the HTML stays on the server; the tab fetches it by `ref`). */
    | { kind: 'mcp_app'; ref: string; title: string; toolUseId: string }
    /** The server's own word on held owner messages (the ones logged as "(queued)"): `sent` = that many went to the model (one joined message), `dropped` = that many never will (the session ended; `stopped` = the owner pressed Stop, which keeps no offer to send again). The tab clears its queue from this, never from guessing. */
    | { kind: 'queue'; state: 'sent' | 'dropped' | 'withdrawn'; count: number; stopped?: true; /** `withdrawn`: the log position (seq) of the owner row the owner took back (Edit or Remove), which the tab drops. */ of?: number }
    | { kind: 'rewind'; /** Rewound to the end of this turn. */ to: number; /** The log position where that turn ended: rows after it, up to this event, are void. */ after: number }
    | { kind: 'note'; text: string; /** Who a message note came from, logged by the server where it was sent (never inferred from the text). Missing on older events and on plain notes. */ from?: 'owner' | 'bot' | 'system' | 'terminal' | 'imported'; botId?: string; /** Files sent with this message (their bytes live in the session's attachment folder). */ attachments?: CodeAttachmentRef[]; /** The brief a session started or resumed with: not a steer. */ first?: boolean; /** The message is a slash command the engine runs (shown as a command, queued behind a running turn, never merged into chat). */ cmd?: true; /** The sender's display name when it is not a Bot of this Mac (an outside agent over MCP: "<client> (outside agent)"). */ name?: string; /** A Claude Code workflow started (task_started, task_type local_workflow): the tab draws a "Workflow started" block that groups its agents and offers the script and Stop entire workflow. */ workflow?: { taskId: string; name: string; description: string; toolUseId?: string } }
  )
export interface CodeMergeJob {
  id: string
  sessionId: string
  repoId: string
  branch: string
  cwd: string
  mode: 'qa' | 'merge'
  state: (typeof CODE_MERGE_STATES)[number]
  qaCommand?: string
  qaExit?: number
  /** Last 20 KB of QA output. */
  qaTail?: string
  error?: string
  createdAt: number
  startedAt?: number
  endedAt?: number
  mergedInto?: string
  pushedAt?: number
}
/** `data` of the `claude-code.session` widget. */
export interface CodeCardData {
  sessionId: string
  /** Continued on another engine: this session is over for good (no Resume); the new one has the worktree. */
  continued?: true
  title: string
  repo: string
  branch?: string
  state: CodeSessionState
  live: boolean
  step?: string
  /** First 30. */
  files: string[]
  filesCount: number
  costUsd: number
  turns: number
  /** The engine account's name when it is not the Default. */
  profile?: string
  startedAt: number
  endedAt?: number
  waiting?: CodeWaiting
  phase?: CodePhase
  editsAuto?: true
  base?: string
  reviewOn?: CodeResult['reviewOn']
  commitsAhead?: number
  filesChanged?: number
  insertions?: number
  deletions?: number
  dirty?: boolean
  pushed?: boolean
  pr?: CodeResult['pr']
  prNote?: string
  /** The worker's final message, first 1,500 characters. */
  message?: string
  /** Why it failed (capped), for the failed card. */
  error?: string
  /** The owner discarded it. */
  discarded?: boolean
  mergedLocally?: boolean
}
export interface CodeDiffFile { path: string; /** A multi-repository session's turn diff: the repository the file sits in. */ repo?: string; status: 'A' | 'M' | 'D' | '?'; binary?: boolean; patch?: string; /** The patch was cut at the size cap. */ cut?: boolean; /** Lines added and removed in the whole patch, set only when it was cut (the shown part under-counts). */ add?: number; del?: number; /** A turn diff: this file came in with a pull, merge or rebase, not from the turn's own edits. */ brought?: boolean; error?: string }
/** Free memory is below 20%: nothing was started; resend with `confirm: true` once the owner agrees. */
export interface CodeNeedsConfirm { needsConfirmation: true; freeMemoryPct: number }
export interface CodeSummary { active: number; queued: number; waiting: number; memoryPct: number }
export interface UpcomingMeeting { id: string; title: string; startsAt: number; attendees: string[]; link?: string }
/** One `audio-capture` provider as the server declares it (platforms absent = any client). */
export interface CaptureProviderInfo { id: CaptureProviderId; label: string; platforms?: string[]; available: boolean; reason?: string }
/** `GET /api/meetings/setup?client=<platform>`: what the Start dialog needs. `resolved` is what `auto` picks for that client. */
export interface MeetingSetup {
  transcriber: { ready: boolean; hint?: string }
  providers: CaptureProviderInfo[]
  resolved: CaptureProviderId
}
/** One PCM frame from the macOS ScreenCaptureKit helper: signed 16-bit little-endian, mono. */
export interface SckFrame { sampleRate: number; pcm: ArrayBuffer }
export interface MeetingsDesktopApi {
  /** macOS system-audio helper (provider `sck`). `available` is false off macOS or when it cannot be built. */
  sck: {
    available(): Promise<boolean>
    /** Spawns the helper; rejects with a plain sentence if permission is missing or the build failed. */
    start(): Promise<void>
    stop(): Promise<void>
    onFrame(cb: (f: SckFrame) => void): () => void
    onError(cb: (message: string) => void): () => void
  }
  /** Main keeps the window-close prompt ("Keep recording?") and the sleep blocker in sync with this. `true` comes before the microphone opens, `false` once every track is released; a paused meeting still holds the microphone. */
  setRecording(state: boolean | 'paused'): Promise<void>
  /** "Stop and close": end the meeting now. Main keeps the window open until setRecording(false). */
  onStop(cb: () => void): () => void
  /** Main window: the assist overlay window and its global shortcuts. */
  overlay: {
    toggle(): Promise<void>
    show(): Promise<void>
    isVisible(): Promise<boolean>
    onVisible(cb: (on: boolean) => void): () => void
    getSettings(): Promise<OverlaySettings>
    setSettings(patch: Partial<OverlaySettings>): Promise<{ ok: true; settings: OverlaySettings } | { ok: false; error: string }>
  }
  /** Overlay window only (#/overlay). */
  overlayWindow: {
    hide(): Promise<void>
    setCompact(on: boolean): Promise<void>
    captureScreen(): Promise<{ ok: true; image: { mediaType: 'image/jpeg'; data: string } } | { ok: false; reason: 'denied' | 'error'; message: string }>
    openScreenSettings(): Promise<void>
    openMain(): Promise<void>
    onCommand(cb: (cmd: 'say' | 'screen') => void): () => void
    getSettings(): Promise<OverlaySettings>
    onSettings(cb: (s: OverlaySettings) => void): () => void
  }
}
/** `GET /api/search?q=` hit. `fileType` set for library docs, canvases, and Bot files. */
export type SearchKind = 'chat' | 'file' | 'library' | 'memory' | 'task' | 'routine'
export interface SearchHit {
  kind: SearchKind
  id: string
  title: string
  detail?: string
  agentId?: string
  /** Set when the hit is a message, so the client can scroll to it. */
  entryId?: string
  fileType?: 'doc' | 'canvas' | 'file'
  version?: number
  /** Library hits: how the item opens (side panel, or outside the app). */
  open?: LibraryItem['open']
  external?: LibraryItem['external']
}

export { hostMatches, isPublicSuffix, registrableDomain } from './psl.js'
export { isSensitiveSite } from './sensitive.js'
export * from './bui/index.js'
export { localFallbacks, type LocalFallback, type LocalFallbackInput } from './localFallbacks.js'
export { HIDDEN, HIDDEN_ID, knownSecrets, redact, redactDeep, redactSecrets, rememberSecret } from './redact.js'
export * from './settings-registry.js'
export * from './settingsNames.js'
export * from './botRelay.js'
export * from './codeSession.js'
export * from './chatgptLimit.js'
export * from './codeClaude.js'
export * from './codeStart.js'
export * from './projectDefaults.js'
export * from './codeMode.js'
export * from './codeCommands.js'
export * from './codeScratch.js'
export * from './codeNote.js'
export * from './codeRowLayout.js'
export * from './codeSnooze.js'
export * from './threadTags.js'
export * from './noticeClass.js'
export * from './stageOpen.js'
export * from './cursor.js'
export * from './engineProfiles.js'
export * from './secretRef.js'
export * from './secretPaths.js'

// ---- Coding environments (plugin claude-code): which computer a session runs on ----
/** The server's own computer when no paired daemon stands for it (the picker shows its hostname). A paired home machine uses its own id instead. */
export const CODE_LOCAL_MACHINE = 'local'
/** One row of the coding environment picker (GET /api/claude-code/machines). */
export interface CodeMachine {
  id: string
  /** The computer's name (daemon hello label, or the server's hostname). */
  label: string
  platform: Platform
  online: boolean
  /** The computer that runs the server: its paths are browsed and spawned directly, no daemon round-trip. */
  server: boolean
  /** This computer runs its own Tabs server (a linked server, Settings > Coding): sessions started here are owned by that server, so they keep running when this computer is closed. */
  peerId?: string
  /** This computer has its own Tabs server this one has not been allowed to link to yet, and sessions here are driven by this server: one yes moves them there. */
  linkAsk?: true
  /** A coding session can start here now (online, and its daemon can run processes). */
  canRun: boolean
  /** Why `canRun` is false, in plain words, for the disabled option. */
  reason?: string
}
export interface CodeMachinesRes { machines: CodeMachine[]; /** The last one the owner started on, else the server's own. */ defaultId: string }
/** GET /api/claude-code/browse: one folder of a computer, for the folder picker. Directories only, `.git` repos flagged. */
export interface CodeBrowseRes { path: string; parent?: string; home: string; dirs: { name: string; repo: boolean }[]; /** This folder is a git repo. */ repo: boolean }

/** A Tabs server on another computer this server is linked to (`GET /api/claude-code/peers`). It owns the sessions started there; this server lists, starts, steers and stops them through it. Never carries the token. */
export interface CodePeer { id: string; name: string; url: string; /** The address in use now, when it is not the one it was linked at. */ route?: string; online: boolean; pairedAt: number; lastOkAt?: number; error?: string; /** The computer that server runs on. */ machineId?: string; machineLabel?: string; sessions?: number }
export * from './sseDelta.js'
export * from './browsersources.js'
export * from './browsershim.js'
export * from './voice/prose.js'
export * from './workflows.js'
export * from './ownerKeys.js'

// ---- Tabs Cloud (plugin cloudsync; docs/cloud-sync.md) ----
export interface CloudState {
  connected: boolean
  url?: string
  email?: string
  device: { id: string; name: string }
  accounts: { id: string; email: string; invalid: boolean }[]
  setupCommand: string
  sessions: { on: boolean; lastAt?: number; error?: string; count: number }
  backup: { on: boolean; ready: boolean; lastAt?: number; error?: string }
  usage?: { bytes: number; max: number }
  devices?: { id: string; name: string; created: number; seen: number; current: boolean }[]
  running: boolean
}
export interface CloudSession {
  id: string
  title: string
  project: string
  engine: string
  branch?: string
  device: string
  updatedAt: number
  turns: number
  running: boolean
  /** This computer already has a session continued from it. */
  here: boolean
}

/** A passkey as Settings lists it. */
export interface PasskeyInfo { id: string; site: string; name: string; createdAt: number; usedAt?: number }
export interface PasskeyStatus { ok: boolean; /** Linux without a keyring: the file is only lightly protected. */ weak: boolean; unlock: 'touchid' | 'pin'; pinSet: boolean }
/** A site asked to make or use a passkey. `exists`: there is one already. `none`: a sign-in Tabs has no passkey for. */
export interface PasskeyAsk { id: string; kind: 'create' | 'get' | 'exists' | 'none'; site: string; account: string; accounts: { id: string; name: string }[]; verify: 'touchid' | 'pin' | 'new-pin' | 'none'; weak: boolean; /** The page, for "Open in Chrome". */ url: string; /** The tab that asked: a tab nobody is looking at gets no prompt. */ guestId: number }
/** `key`: use a security key instead. */
export type PasskeyReply = { t: 'ok'; account?: string; pin?: string } | { t: 'key' | 'cancel'; account?: undefined; pin?: undefined }
