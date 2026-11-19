/**
 * Every settings row the desktop shows, one entry each. Metadata only: pages stay hand-written and tag each row
 * with `data-setting="<id>"`. It drives search, deep links, tier gating and the "every id renders once" test.
 * `section` is the Settings page the row lives on (the settings consolidation plan §4.3); ids keep the prefix of the page they came from.
 */

export type SettingsScope = 'account' | 'bot' | 'mac' | 'device'
/** everyday: always shown. more: shown under the page's collapsed "More" group. dev: Dev mode only. */
export type SettingsTier = 'everyday' | 'more' | 'dev'
export type SettingsPlatform = 'mac' | 'ios'
/** The five everyday pages, the Advanced page, three Dev pages, and the Bot editor (`bot/<tab>`): a row that moved onto a Bot points there. */
export type SettingsTarget = 'general' | 'models' | 'safety' | 'connections' | 'voice' | 'advanced' | `advanced/${string}` | `bot/${string}`

export interface SettingsEntry {
  id: string
  /** The Settings page that holds the row (lib/nav.ts SETTINGS_PAGES), or `bot/<tab>` when the row lives in the Bot editor. */
  section: string
  group?: string
  label: string
  keywords: string[]
  /** Names this row went by before, so search still finds it. */
  retired: string[]
  scope: SettingsScope
  /** Server settings key, when the row edits one. */
  key?: string
  tier: SettingsTier
  platforms: SettingsPlatform[]
  /** Same as `section`; kept so older callers keep working. */
  target: SettingsTarget
  /** Not on a fresh default page: needs data, a plugin, a native helper, or a detail view to be open. */
  conditional?: boolean
}

type Opt = { g?: string; kw?: string[]; was?: string[]; scope?: SettingsScope; key?: string; tier?: SettingsTier; ios?: true; cond?: true }

/** Pages that only exist in Dev mode: every row on them is dev tier unless it says otherwise. */
const DEV_PAGES = new Set(['computer', 'context', 'limits', 'loop', 'rawhealth'])

const e = (id: string, label: string, target: SettingsTarget, o: Opt = {}): SettingsEntry => {
  const prefix = id.slice(0, id.indexOf('.'))
  return {
    id, section: target, ...(o.g ? { group: o.g } : {}), label, keywords: o.kw ?? [], retired: o.was ?? [],
    scope: o.scope ?? 'account', ...(o.key ? { key: o.key } : {}),
    tier: o.tier ?? (DEV_PAGES.has(prefix) ? 'dev' : 'everyday'),
    platforms: o.ios ? ['mac', 'ios'] : ['mac'],
    target, ...(o.cond ? { conditional: true } : {}),
  }
}

/** The ten approval surfaces (SURFACES in index.ts; a test keeps these in step). */
export const SETTINGS_SURFACES = [
  ['host_shell', 'Commands on this Mac'], ['host_read', 'Reading files on this Mac'], ['host_write', 'Writing files on this Mac'],
  ['box_shell', "Commands on a Bot's computer"], ['automation_write', 'Routines and automations'], ['subagent', 'Subagents'],
  ['outbound', 'Sending outside Boathouse'], ['writes', 'Connected app writes'], ['computer', "Operating a Bot's screen"], ['browser', 'Acting in Chrome'],
] as const

/** Context page number fields (FIELDS in desktop lib/context.ts; a desktop test keeps these in step). */
export const SETTINGS_CONTEXT_FIELDS = [
  ['ownWakeLines', 'Own memory at wake'], ['sharedWakeLines', 'Shared memory at wake'], ['filesInlineTokens', 'Files shown inline'], ['spillChars', 'Long tool output'],
  ['clearTrigger', 'Clear old tool results at'], ['clearKeep', 'Keep latest'], ['clearAtLeast', 'Clear at least'], ['heartbeatExchanges', 'Heartbeat memory'],
] as const

export const SETTINGS_REGISTRY: readonly SettingsEntry[] = [
  // General
  e('general.notifications', 'Notifications', 'connections', { key: 'budget.ntfy', ios: true, kw: ['phone notifications', 'topic', 'send test', 'phone', 'ntfy', 'push', 'alerts'], was: ['Phone notifications'] }),
  e('general.timezone', 'Timezone', 'advanced', { key: 'timezone', kw: ['time zone', 'clock'] }),
  e('general.browser', 'Browser', 'general', { scope: 'mac', kw: ['boathouse browser', 'window', 'take over', 'idle', 'import from chrome', 'cookies', 'logins', 'bookmarks', 'favorites', 'history', 'remove imported', 'import again', 'address bar'], was: ['Boathouse browser'] }),
  e('general.browser-passwords', 'Saved passwords', 'general', { scope: 'mac', kw: ['autofill', 'key', 'remove', 'chrome'] }),
  e('general.browser-history', 'Browsing history', 'general', { scope: 'mac', kw: ['clear', 'address bar', 'suggestions'] }),
  e('general.browser-shared', 'Shared with Bots', 'general', { scope: 'mac', kw: ['chrome logins', 'cookies', 'login', 'revoke', 'hand to', 'stop sharing'], was: ['Logins', 'Chrome logins'] }),
  e('general.browser-sites', 'Site permissions', 'general', { scope: 'mac', kw: ['camera', 'microphone', 'location', 'geolocation', 'notifications', 'clipboard', 'allow', 'block', 'site settings'] }),
  e('general.browser-default', 'Make Boathouse your default browser', 'general', { scope: 'mac', kw: ['links', 'open links'] }),
  e('general.dev-mode', 'Dev mode', 'advanced', { scope: 'mac', kw: ['advanced', 'technical', 'developer'], was: ['Tweaker', 'Advanced mode'] }),
  e('general.setup', 'Get started', 'general', { scope: 'mac', kw: ['onboarding', 'set up again', 'run setup again', 'welcome', 'setup', 'import from chrome', 'connect a model', 'first bot'] }),

  // Appearance
  e('appearance.theme', 'Theme', 'general', { key: 'theme', kw: ['dark', 'light', 'colors'] }),
  e('general.search-engine', 'Search engine', 'general', { key: 'searchEngine', kw: ['instant commands', 'search destination', 'google', 'duckduckgo', 'bing', 'brave', 'browser', 'address bar', 'web'], was: ['Search destination'] }),
  e('appearance.panel-side', 'Panel side', 'general', { key: 'stageSide', kw: ['left', 'right', 'stage', 'tabs', 'panel', 'side'] }),
  e('appearance.accent', 'Accent', 'general', { key: 'accent', kw: ['color', 'highlight'] }),
  e('appearance.font', 'Font', 'general', { key: 'fontFamily', kw: ['typeface', 'serif', 'mono'] }),
  e('appearance.text-size', 'Text size', 'general', { key: 'density', kw: ['density', 'compact', 'comfortable'] }),
  e('appearance.dashboard-style', 'Style of pages a Bot builds', 'advanced', { key: 'dashboardStyle', kw: ['pages', 'generated ui'], was: ['Dashboard style'] }),

  // Autonomy
  e('autonomy.level', 'How much the Bot does on its own', 'safety', { key: 'autonomy', ios: true, kw: ['autonomy level', 'ask first', 'review then act', 'act on its own', 'permissions'], was: ['Approvals', 'Permissions'] }),
  e('autonomy.override', 'Custom settings', 'advanced/tuning', { tier: 'dev', key: 'autonomyOverride', cond: true, kw: ['manual', 'switches', 'set these myself'], was: ['Set these myself'] }), // shown once a per-area choice made the level Custom
  e('autonomy.danger', 'Always ask me before', 'safety', { key: 'assistant.danger', kw: ['danger', 'destructive', 'delete', 'purchase'] }),
  e('autonomy.allow-rules', 'Always allow', 'advanced/tuning', { tier: 'dev', key: 'autoReview.allowInstructions', kw: ['standing rules'], was: ['Allow rules'] }),
  e('autonomy.block-rules', 'Never allow', 'advanced/tuning', { tier: 'dev', key: 'autoReview.blockInstructions', kw: ['standing rules'], was: ['Block rules'] }),
  e('autonomy.standing', 'Standing permissions', 'bot/permissions', { scope: 'bot', ios: true, kw: ['always allow', 'tools'] }),
  e('autonomy.trusted-domains', 'Trusted sites', 'safety', { key: 'trustedDomains', ios: true, was: ['Trusted domains'], kw: ['sites', 'web fetch', 'allowlist'] }),
  e('autonomy.skip-permissions', 'Chats acting on their own', 'bot/permissions', { scope: 'bot', kw: ['bypass', 'skip permissions', 'never asks'], was: ['Skip permissions by Bot', 'Bots that never ask'] }),
  e('autonomy.resume', 'Unfinished work', 'advanced', { scope: 'mac', kw: ['crash', 'recovery', 'restart'], was: ['Resume interrupted work on launch'] }),
  ...SETTINGS_SURFACES.map(([s, label]) => e(`autonomy.mode.${s}`, label, 'advanced/tuning', { tier: 'dev', g: 'approvals', scope: 'bot', key: `approvalModes.${s}`, kw: ['approval mode', 'per-action'] })),

  // Apps
  e('apps.list', 'Apps', 'connections', { ios: true, kw: ['accounts', 'google', 'mcp', 'integrations'], was: ['Plugins'] }),
  e('apps.add-server', 'Add a custom app', 'connections', { kw: ['mcp', 'connect', 'server'], was: ['Add server'] }),
  e('apps.plugins', 'Built-in features', 'advanced/engines', { tier: 'dev', kw: ['packages', 'built in', 'plugins'], was: ['Plugins'] }),
  e('apps.skills', 'Skills', 'connections', { kw: ['add skill', 'prompts', 'instructions'], was: ['Add skill'] }),
  e('apps.engines', 'Engines', 'advanced/engines', { tier: 'dev', kw: ['capabilities', 'providers', 'implementation'] }),
  e('apps.catalog', 'Get more plugins', 'advanced/engines', { tier: 'dev', kw: ['install', 'catalog', 'url'] }),
  e('apps.unsigned', 'Allow unsigned plugins', 'advanced/engines', { tier: 'dev', key: 'allowUnsignedPlugins', kw: ['signature', 'signed', 'third-party', 'install'] }),
  e('apps.used-by', 'Used by', 'bot/permissions', { g: 'detail', scope: 'bot', cond: true, kw: ['which bots'] }),
  e('apps.tools', 'What it can do', 'connections', { g: 'detail', scope: 'bot', cond: true, kw: ['tool policy', 'allow', 'ask', 'block'] }),
  e('apps.plugin-admin', 'Plugin availability and source', 'advanced/engines', { tier: 'dev', g: 'detail', cond: true, kw: ['remove', 'update', 'whole app'] }),
  e('apps.memory-io', 'Export and import memories', 'advanced', { g: 'detail', cond: true, kw: ['jsonl', 'backup'] }),
  e('apps.view.backup', 'Backups', 'safety', { g: 'detail', cond: true, kw: ['snapshots', 'encryption', 'restore'] }),
  e('apps.view.claude-code', 'Claude Code', 'connections', { g: 'detail', cond: true, kw: ['repos', 'sessions', 'limits'] }),
  e('apps.view.codex-cli', 'Codex', 'connections', { g: 'detail', cond: true, kw: ['codex', 'openai', 'cli', 'sign in', 'version', 'coding'] }),
  e('apps.view.google', 'Google accounts', 'connections', { g: 'detail', cond: true, kw: ['gmail', 'calendar', 'oauth'], was: ['Google Workspace'] }),
  e('apps.view.imessage', 'Messages', 'connections', { g: 'detail', cond: true, kw: ['imessage', 'recipients'] }),
  e('apps.view.meetings', 'Meetings', 'connections', { g: 'detail', cond: true, kw: ['briefings', 'before meetings', 'meeting cards', 'notes', 'overlay', 'microphone', 'shortcuts'], was: ['Briefings'] }),
  e('apps.view.vault', 'Secrets', 'safety', { g: 'detail', cond: true, kw: ['vault', 'passwords', '1password'] }),

  // Devices
  e('devices.paired', 'Paired devices', 'connections', { kw: ['pair a phone', 'tailscale', 'qr', 'code', 'phone', 'revoke'], was: ['Pair a phone'] }),
  e('devices.pair-home', 'Connect to another Boathouse', 'advanced', { scope: 'mac', kw: ['remote server', 'home'], was: ['Pair this computer with a home device'] }),
  e('devices.phone-access', 'Phone access', 'advanced/server', { scope: 'mac', tier: 'dev', cond: true, kw: ['tailscale', 'bind'] }),
  e('devices.capture', 'Browser & Mac capture', 'advanced/server', { tier: 'dev', kw: ['token', 'extension'] }),

  // Voice (the Voice page hosts dictation and instant commands; the notch rows live on Appearance)
  e('voice.dictation-key', 'Dictate in a chat', 'voice', { g: 'voice', scope: 'mac', kw: ['hold fn', 'composer', 'shortcut'], was: ['Dictation'] }),
  e('voice.sidebar-key', 'Hide the sidebar', 'voice', { g: 'voice', scope: 'mac', kw: ['command backslash', 'sidebar', 'rail', 'hide', 'shortcut'] }),
  e('voice.voice', 'Voice', 'voice', { g: 'voice', scope: 'mac', key: 'voice.openaiVoice', kw: ['speech', 'sample', 'say'] }),
  e('voice.speed', 'Speaking speed', 'voice', { g: 'voice', scope: 'mac', key: 'voice.speechWpm', kw: ['wpm', 'rate', 'talk speed'], was: ['Live voice speed'] }),
  e('voice.wake', 'Wake word', 'voice', { g: 'voice', scope: 'mac', key: 'voice.wake', kw: ['hey boathouse', 'hands free'] }),
  e('voice.on-device', 'Keep my speech on this Mac', 'advanced', { g: 'voice', scope: 'mac', key: 'voice.transcriber', kw: ['apple', 'local', 'transcription'], was: ['On-device transcription'] }),
  e('voice.mic', 'Microphone', 'voice', { g: 'voice', scope: 'mac', kw: ['accessibility', 'input monitoring', 'fn key', 'allow pasting', 'window and music control', 'permission', 'access'], was: ['Allow pasting into other apps', 'Allow the fn key', 'Allow window and music control'] }),
  e('voice.stt-engine', 'Dictation engine', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.stt', kw: ['whisper', 'openai', 'transcription'] }),
  e('voice.transcriber', 'Local transcription model', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', cond: true, kw: ['whisper.cpp', 'model size', 'homebrew'] }),
  e('voice.setup-key', 'Dictation setup', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', cond: true, kw: ['openai key'] }),
  e('voice.shortcut', 'Open voice shortcut', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.shortcut', kw: ['fn', 'hotkey'] }),
  e('voice.ptt', 'Push-to-talk', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.pttShortcut', kw: ['input monitoring', 'fn'] }),
  e('voice.tts-engine', 'Spoken reply engine', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.tts', kw: ['macos voice', 'openai'] }),
  e('voice.pause', 'Pause before done', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.vadSilenceMs', kw: ['silence', 'vad'] }),
  e('voice.dictate', 'Dictate anywhere', 'voice', { g: 'dictate', scope: 'mac', cond: true, kw: ['shortcut', 'hotkey', 'paste', 'any app'], was: ['Dictate anywhere shortcut'] }),
  e('voice.commands', 'Instant commands', 'voice', { g: 'commands', scope: 'mac', cond: true, kw: ['hold fn', 'open app', 'no model'] }),
  e('voice.notch', 'Show Bots in the menu bar', 'general', { g: 'notch', scope: 'mac', cond: true, kw: ['notch', 'pill', 'menu bar', 'crew', 'rowers'] }),

  // Routines
  e('routines.recovery', 'Interrupted work', 'bot/routines', { cond: true, kw: ['resume', 'crash'] }),
  e('routines.add', 'Add a routine', 'bot/routines', { kw: ['schedule', 'cron', 'repeat'] }),
  e('routines.list', 'Routines', 'bot/routines', { scope: 'bot', kw: ['scheduled', 'tasks'], was: ['Tasks'] }),
  e('insight.jobs', 'Saved jobs', 'bot/routines', { kw: ['jobs', 'saved prompts', 'run', 'rerun'] }),
  e('routines.proactive', 'Check-ins', 'bot/routines', { kw: ['check every', 'hours', 'interval', 'inbox', 'mail', 'calendar'], was: ['Check every', 'Proactive check-ins'] }),
  e('routines.run-now', 'Run a check now', 'advanced/server', { tier: 'dev', kw: ['sweep'] }),

  // Models (the Models page; per-Bot models live on Bots)
  e('models.default', 'Main model', 'models', { key: 'model', kw: ['llm', 'claude', 'gpt', 'default model'], was: ['Default model'] }),
  e('models.reviewer', 'Background model', 'models', { key: 'reviewerModel', kw: ['cheap model', 'quick checks', 'titles', 'auto approval', 'safety check', 'risky actions', 'reviewer'], was: ['Safety check model', 'Reviewer', 'Reviewer model', 'Activity line model', 'Quick checks', 'Quick check model'] }),
  e('models.effort', 'Thinking effort', 'advanced', { key: 'effort', kw: ['thinking', 'reasoning', 'effort'], was: ['Effort'] }),
  e('models.per-bot', 'Bot models', 'bot/model', { scope: 'bot', kw: ['override', 'model per bot'], was: ['Per Bot'] }),
  e('models.chatgpt-plan', 'ChatGPT plan', 'models', { kw: ['subscription', 'sign in', 'openai'] }),
  e('models.plan-fallback', 'If my ChatGPT plan runs out', 'models', { key: 'planFallback', cond: true, kw: ['api key', 'chatgpt', 'plan fallback'], was: ['When my ChatGPT plan runs out, use my API key', 'Never use my API key while signed in', 'Plan fallback', 'ChatGPT plan only'] }),
  e('models.coding-engine', 'Coding engine', 'models', { kw: ['opencode', 'codex', 'claude code', 'coding', 'default engine', 'sessions'] }),
  e('models.opencode', 'OpenCode', 'models', { kw: ['opencode', 'cli', 'sign in', 'auth login', 'version', 'coding'] }),
  e('models.codex', 'Codex', 'models', { kw: ['codex', 'openai', 'cli', 'sign in', 'login', 'version', 'coding', 'chatgpt'] }),
  e('models.cursor', 'Cursor', 'models', { kw: ['cursor', 'cli', 'sign in', 'login', 'version', 'coding', 'agent'] }),
  e('models.opencode-bots', 'Use OpenCode models for Bots', 'models', { cond: true, kw: ['opencode', 'models', 'bots', 'chat', 'sign in', 'provider'] }),
  e('models.acp-agents', 'Other agents', 'models', { kw: ['acp', 'gemini', 'kiro', 'grok', 'agent client protocol', 'other agent', 'coding', 'cli', 'custom command', 'preset'] }),
  e('models.per-bot-coding-engine', 'Bot coding engine', 'bot/model', { scope: 'bot', kw: ['opencode', 'codex', 'claude code', 'coding engine'] }),
  e('models.engine-accounts', 'Engine accounts', 'models', { kw: ['work', 'personal', 'login', 'account', 'claude code', 'codex', 'cursor', 'profile', 'sign in'] }),
  e('models.accounts.claude-code', 'Claude Code accounts', 'models', { kw: ['work', 'personal', 'login', 'account', 'claude-code', 'profile'] }),
  e('models.accounts.codex', 'Codex accounts', 'models', { kw: ['work', 'personal', 'login', 'account', 'codex', 'profile'] }),
  e('models.accounts.cursor', 'Cursor accounts', 'models', { kw: ['work', 'personal', 'login', 'account', 'cursor', 'profile'] }),
  e('models.claude-plan', 'Claude plan', 'models', { cond: true, kw: ['claude code', 'subscription', 'cli'], was: ['Claude plan (CLI)'] }),
  e('models.model-details', 'Model details', 'advanced/engines', { tier: 'dev', key: 'modelOverrides', kw: ['context window', 'vision', 'price', 'reasoning', 'override'] }),
  e('models.custom-providers', 'Add another provider', 'models', { cond: true, kw: ['openai compatible', 'openrouter', 'groq', 'together', 'base url', 'address', 'custom endpoint', 'lm studio', 'ollama'], was: ['Add provider'] }),
  e('models.providers', 'Connect', 'models', { kw: ['api key', 'anthropic', 'openai', 'fireworks', 'providers'], was: ['Providers'] }),
  e('models.local-backend', 'Models on this Mac', 'advanced/engines', { tier: 'dev', kw: ['llama', 'ollama', 'openai compatible', 'local backend'], was: ['Local backend'] }),

  // Usage (the Usage page: spend and spending caps)
  e('usage.details', 'Usage details', 'models', { cond: true, kw: ['range', 'today', 'daily spend', 'spend by bot', 'where it goes', 'spend by model', 'paid with', 'chart', 'cost', 'tokens', 'breakdown'], was: ['Range', 'Today', 'Daily spend', 'Spend by Bot', 'Where it goes', 'Spend by model', 'Paid with'] }),
  e('usage.cap-per-bot', 'Each Bot, per day', 'models', { key: 'budget.dailyUsdPerBot', kw: ['daily cap', 'limit', 'budget'], was: ['Limits', 'Per Bot (USD)'] }),
  e('usage.cap-total', 'All Bots, per day', 'models', { key: 'budget.dailyUsdTotal', kw: ['daily cap', 'limit', 'budget'], was: ['All Bots (USD)', 'Spending caps'] }),
  e('usage.cap-provider', 'Per provider caps', 'advanced/tuning', { tier: 'dev', key: 'budget.perProvider' }),
  e('usage.cap-feature', 'Per feature caps', 'advanced/tuning', { tier: 'dev', key: 'budget.perFeature' }),
  e('usage.hard-stop', 'Stop at the limit', 'models', { key: 'budget.hardStop', kw: ['hard stop'], was: ['Stop calls at the limit'] }),

  // Health (System)
  e('health.checklist', 'Bot computer checklist', 'advanced/engines', { tier: 'dev', cond: true, scope: 'mac', kw: ['docker', 'runtime', 'image', 'phone access'], was: ['System'] }),
  e('health.server', 'Server', 'advanced/server', { tier: 'dev', scope: 'mac', kw: ['remote', 'url', 'token', 'local'], was: ['Server'] }),
  e('health.kill-switch', 'Stop all', 'safety', { kw: ['halt', 'resume', 'kill switch'] }),
  e('health.local-exec', 'Commands on this Mac', 'advanced/tuning', { tier: 'dev', scope: 'mac', kw: ['commands', 'run on this mac'], was: ['Local execution'] }),
  e('health.webhooks', 'Let other apps start routines', 'advanced', { key: 'allowWebhooks', kw: ['webhook', 'web link'], was: ['Incoming webhooks'] }),

  // Memory
  e('memory.search', 'Search memories', 'bot/memory', { scope: 'mac', cond: true }),
  e('memory.this-bot', 'This Bot memories', 'bot/memory', { scope: 'bot', cond: true, kw: ['remember', 'edit', 'delete'] }),
  e('memory.shared', 'Shared memories', 'bot/memory', { cond: true, kw: ['about you', 'owner'] }),
  e('memory.corrections', 'Corrections', 'bot/memory', { scope: 'bot', cond: true, kw: ['learned', 'feedback'] }),
  e('memory.summaries', 'Summaries', 'advanced/tuning', { tier: 'dev', cond: true }),
  e('memory.search-model', 'Search model', 'advanced/tuning', { tier: 'dev', cond: true, kw: ['embedding', 'retrieval'] }),

  // Activity
  e('activity.feed', 'Activity', 'safety', { kw: ['bot to bot', 'bot messages', 'audit', 'undo', 'log'], was: ['Bot messages'] }),

  // Computer
  e('computer.runtime', 'Bot computers run in', 'advanced/engines', { cond: true, kw: ['docker', 'apple container', 'sandbox'] }),
  e('computer.boxes', 'Bot computers', 'bot/computer', { scope: 'bot', cond: true, kw: ['memory limit', 'dock', 'snapshot', 'reset', 'update'] }),
  e('computer.unused-storage', 'Unused storage', 'advanced/engines', { cond: true, kw: ['clean up', 'volumes'] }),

  // Context
  e('context.tree', 'Conversation tree', 'advanced/tuning', { key: 'loop.ctxtree', kw: ['summaries', 'fold'] }),
  e('context.preset', 'Context preset', 'advanced/tuning', { scope: 'bot', kw: ['lean', 'balanced', 'generous'] }),
  ...SETTINGS_CONTEXT_FIELDS.map(([k, label]) => e(`context.field.${k}`, label, 'advanced/tuning', { scope: 'bot', key: `context.${k}` })),
  e('context.tool-search', 'Tool search', 'advanced/tuning', { scope: 'bot', key: 'loop.toolSearch' }),
  e('context.compaction', 'Compaction', 'advanced/tuning', { scope: 'bot', key: 'loop.compaction', kw: ['long chat'] }),
  e('context.index', 'Context index', 'advanced/tuning', { scope: 'bot', key: 'context.contextIndex' }),
  e('context.excerpts', 'Quote relevant passages', 'advanced/tuning', { scope: 'bot', key: 'context.retrieveExcerpts', kw: ['retrieval', 'sources'] }),
  e('context.retrieval', 'Retrieval options', 'advanced/tuning', { cond: true, kw: ['rerank', 'search'] }),
  e('context.preview-for', 'Preview for', 'advanced/tuning', { scope: 'mac', cond: true }),
  e('context.preview', 'Prompt size', 'advanced/tuning', { cond: true, kw: ['tokens', 'weight'] }),
  e('context.overrides', 'Per-Bot overrides', 'advanced/tuning', { scope: 'bot', kw: ['reset'] }),

  // Limits (the "Agent loop" page)
  e('limits.max-steps', 'Max steps per turn', 'advanced/tuning', { key: 'loop.maxRounds', kw: ['rounds'], was: ['Limits'] }),
  e('limits.persistence', 'Persistence', 'advanced/tuning', { key: 'loop.persistence', kw: ['retry'] }),
  e('limits.subagent-steps', 'Max steps per subagent', 'advanced/tuning', { key: 'loop.subagentMaxRounds' }),
  e('limits.subagent-parallel', 'Parallel subagents', 'advanced/tuning', { key: 'loop.subagentMaxConcurrent' }),
  e('limits.job-stall', 'Job stall', 'advanced/tuning', { key: 'loop.jobStallMin', kw: ['background job'] }),
  e('limits.crew-cost-cap', 'Cost cap per owner message', 'advanced/tuning', { key: 'crew.costCapUsd', kw: ['crew'] }),
  e('limits.concierge', 'Concierge routing', 'advanced/tuning', { key: 'crew.concierge', kw: ['crew', 'router'] }),
  e('limits.bot-hourly', 'Bot-started chats, per crew, per hour', 'advanced/tuning', { key: 'crew.botHourlyUsd' }),
  e('limits.bot-global-hourly', 'Bot-to-Bot chats, all crews, per hour', 'advanced/tuning', { key: 'crew.botGlobalHourlyUsd' }),

  // Loop log
  e('loop.log', 'Loop log', 'advanced/server', { kw: ['agent loop', 'debug'] }),
  e('loop.errors', 'Recent errors', 'advanced/server', { kw: ['crashes'] }),

  // Raw health
  e('rawhealth.summary', 'Raw health', 'advanced/server', { kw: ['crashes', 'failed wakes', 'stuck jobs'] }),
  e('rawhealth.errors', 'Errors by surface', 'advanced/server'),
  e('rawhealth.digest', 'Tell me when things keep failing', 'advanced/server', { key: 'healthDigest.enabled', kw: ['daily digest'] }),
  e('rawhealth.digest-threshold', 'Failures needed', 'advanced/server', { key: 'healthDigest.threshold' }),

  // Coding: worktrees (the Claude Code app page; stored in the plugin's config, not a server settings key)
  e('coding.branch-prefix', 'Branch prefix', 'connections', { g: 'detail', cond: true, kw: ['worktree', 'branch name', 'session branches', 'git', 'coding'] }),
  e('coding.worktree-location', 'Worktree location', 'connections', { g: 'detail', cond: true, kw: ['worktree', 'folder', 'directory', 'per repo', 'git', 'coding'] }),
  e('coding.worktree-cleanup', 'Clean up finished worktrees', 'connections', { g: 'detail', cond: true, kw: ['worktree', 'remove', 'merged', 'delete', 'git', 'coding'] }),
  e('coding.notify', 'Notify me about coding sessions', 'connections', { g: 'detail', cond: true, kw: ['notification', 'alert', 'banner', 'toast', 'push', 'phone', 'needs me', 'finished', 'failed', 'merged', 'coding'] }),
  e('coding.global-setup', 'Use my global Claude Code setup', 'connections', { g: 'detail', cond: true, kw: ['claude', 'mcp', 'hooks', 'plugins', 'claude.md', 'user settings', 'serena', 'coding'] }),
]

/** Settings that were removed: not rows, but search still answers for them and says where the choice went. Stored values keep working. */
export interface RemovedSetting { label: string; was: string[]; where: string }
export const REMOVED_SETTINGS: readonly RemovedSetting[] = [
  { label: 'Corner radius, chat width, message bubbles', was: ['corner radius', 'radius', 'round', 'sharp', 'chat width', 'narrow', 'wide', 'message bubbles', 'bubbles'], where: 'Removed: one fixed look' },
  { label: 'Show Bot edits in documents', was: ['doc diffs', 'document diffs', 'bot edits', 'changes'], where: 'Removed: always on, every edit has Undo' },
  { label: 'Describe your style', was: ['style prompt', 'custom style', 'dashboard style prompt'], where: 'Removed: tell the Bot in chat' },
  { label: 'Animated avatar', was: ['avatar', 'presence', 'motion'], where: 'Removed: avatars are always animated' },
  { label: 'Menu bar: hide in full screen, other displays, display', was: ['notch', 'full screen', 'other displays', 'display', 'monitor'], where: 'Removed: sensible defaults' },
  { label: 'Show what the Bot is doing', was: ['activity line', 'status line', 'live activity'], where: 'Removed: the status line is always on' },
  { label: 'Backup model', was: ['fallback model', 'failover', 'outage'], where: 'Removed: chosen from the models you have connected' },
  { label: 'Save long replies as files', was: ['autosave', 'long replies'], where: 'Removed: always on, delete files in the Library' },
  { label: 'Spoken replies model', was: ['voice model', 'spoken replies'], where: 'Removed: Automatic is always right' },
  { label: 'New tab and close tab shortcuts', was: ['new tab', 'close tab', 'command t', 'command w', 'thread shortcut'], where: 'Removed: there are no tabs' },
  { label: 'Instant commands list, where speech goes', was: ['commands list', 'where speech goes'], where: 'Now the help line under Instant commands' },
  { label: 'Waiting on you', was: ['inbox', 'requests'], where: 'Removed: waiting Bots ask in their chat' },
  { label: 'Check-in options', was: ['check-in options', 'checkin schema'], where: 'Removed: each Bot has its own check-in settings' },
  { label: 'Memory conflicts', was: ['conflicts', 'contradiction', 'superseded'], where: 'Removed' },
  { label: 'Needs attention', was: ['errors', 'failed', 'problems', 'health'], where: 'Removed from General: errors are under Dev mode, Server and logs' },
  { label: 'Bot picker on Memory', was: ['memory bot'], where: 'Memory is on each Bot' },
]

/** Removed settings whose name or old keywords match every word of `q`. */
export function searchRemoved(q: string): RemovedSetting[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return REMOVED_SETTINGS.filter((r) => { const hay = [r.label, ...r.was].join(' ').toLowerCase(); return words.every((w) => hay.includes(w)) })
}

const BY_ID = new Map(SETTINGS_REGISTRY.map((x) => [x.id, x]))

export const settingsEntry = (id: string): SettingsEntry | undefined => BY_ID.get(id)

export const entriesFor = (section: string): SettingsEntry[] => SETTINGS_REGISTRY.filter((x) => x.section === section)

/** Entries matching every word of `q` in the label, keywords, retired names, id or key; label hits first. */
export function searchSettings(q: string): SettingsEntry[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const score = (x: SettingsEntry): number => {
    const label = x.label.toLowerCase()
    const hay = [label, ...x.keywords, ...x.retired, x.id, x.key ?? '', x.section].join(' ').toLowerCase()
    if (!words.every((w) => hay.includes(w))) return -1
    return words.every((w) => label.includes(w)) ? (label.startsWith(words[0]!) ? 3 : 2) : 1
  }
  return SETTINGS_REGISTRY.map((x) => [x, score(x)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([x]) => x)
}
