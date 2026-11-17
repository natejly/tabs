/**
 * Every settings row the desktop shows, one entry each. Metadata only: pages stay hand-written and tag each row
 * with `data-setting="<id>"`. It drives search, deep links, tier gating and the "every id renders once" test.
 * `section` is the Settings page the row lives on (the settings consolidation plan §4.3); ids keep the prefix of the page they came from.
 */

export type SettingsScope = 'account' | 'bot' | 'mac' | 'device'
/** everyday: always shown. more: shown under the page's collapsed "More" group. dev: Dev mode only. */
export type SettingsTier = 'everyday' | 'more' | 'dev'
export type SettingsPlatform = 'mac' | 'ios'
export type SettingsTarget = 'general' | 'models' | 'bots' | 'voice' | 'memory' | 'connections' | 'privacy' | 'usage' | `advanced/${string}`

export interface SettingsEntry {
  id: string
  /** The Settings page that holds the row (lib/nav.ts SETTINGS_PAGES). */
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
  e('general.notifications', 'Notifications', 'connections', { key: 'budget.ntfy', ios: true, kw: ['phone', 'ntfy', 'push', 'alerts'] }),
  e('general.timezone', 'Timezone', 'general', { key: 'timezone', kw: ['time zone', 'clock'] }),
  e('general.logins', 'Logins', 'privacy', { ios: true, cond: true, kw: ['chrome', 'cookies', 'sites'], was: ['Chrome logins'] }),
  e('general.browser', 'Browser', 'general', { scope: 'mac', kw: ['import from chrome', 'cookies', 'logins', 'bookmarks', 'favorites', 'history', 'remove imported', 'import again', 'address bar'] }),
  e('general.browser-passwords', 'Saved passwords', 'general', { scope: 'mac', kw: ['autofill', 'key', 'remove', 'chrome'] }),
  e('general.browser-history', 'Browsing history', 'general', { scope: 'mac', kw: ['clear', 'address bar', 'suggestions'] }),
  e('general.browser-shared', 'Shared with Bots', 'general', { scope: 'mac', kw: ['login', 'revoke', 'hand to', 'stop sharing'] }),
  e('general.browser-default', 'Make Boathouse your default browser', 'general', { scope: 'mac', kw: ['links', 'open links'] }),
  e('general.dev-mode', 'Dev mode', 'general', { scope: 'mac', kw: ['advanced', 'technical', 'developer'], was: ['Tweaker', 'Advanced mode'] }),
  e('general.setup', 'Setup', 'general', { scope: 'mac', kw: ['onboarding', 'set up again', 'welcome'] }),

  // Appearance
  e('appearance.theme', 'Theme', 'general', { key: 'theme', kw: ['dark', 'light', 'colors'] }),
  e('general.search-engine', 'Search engine', 'general', { key: 'searchEngine', kw: ['google', 'duckduckgo', 'bing', 'brave', 'browser', 'address bar', 'web'] }),
  e('appearance.accent', 'Accent', 'general', { key: 'accent', kw: ['color', 'highlight'] }),
  e('appearance.font', 'Font', 'general', { key: 'fontFamily', kw: ['typeface', 'serif', 'mono'] }),
  e('appearance.text-size', 'Text size', 'general', { key: 'density', kw: ['density', 'compact', 'comfortable'] }),
  e('appearance.corner-radius', 'Corner radius', 'general', { tier: 'more', key: 'radius', kw: ['round', 'sharp'] }),
  e('appearance.chat-width', 'Chat width', 'general', { tier: 'more', key: 'chatWidth', kw: ['narrow', 'wide'] }),
  e('appearance.bubbles', 'Message bubbles', 'general', { tier: 'more', key: 'messageBubbles' }),
  e('appearance.doc-diffs', 'Show Bot edits in documents', 'general', { key: 'docDiffs', kw: ['changes', 'undo'], was: ['Show document diffs for agent edits'] }),
  e('appearance.dashboard-style', 'Style of pages a Bot builds', 'general', { key: 'dashboardStyle', kw: ['pages', 'generated ui'], was: ['Dashboard style'] }),
  e('appearance.style-prompt', 'Describe your style', 'general', { key: 'dashboardStylePrompt', cond: true, was: ['Custom style prompt'] }),
  e('appearance.avatar', 'Animated avatar', 'general', { scope: 'mac', cond: true, kw: ['presence', 'motion'] }),

  // Autonomy
  e('autonomy.level', 'How much the Bot does on its own', 'privacy', { key: 'autonomy', ios: true, kw: ['autonomy level', 'ask first', 'review then act', 'act on its own', 'permissions'], was: ['Approvals', 'Permissions'] }),
  e('autonomy.override', 'Custom settings', 'privacy', { key: 'autonomyOverride', cond: true, kw: ['manual', 'switches', 'set these myself'], was: ['Set these myself'] }), // shown once a per-area choice made the level Custom
  e('autonomy.waiting', 'Waiting on you', 'privacy', { ios: true, kw: ['inbox', 'requests'] }),
  e('autonomy.danger', 'Always ask me before', 'privacy', { key: 'assistant.danger', kw: ['danger', 'destructive', 'delete', 'purchase'] }),
  e('autonomy.allow-rules', 'Always allow', 'privacy', { tier: 'more', key: 'autoReview.allowInstructions', kw: ['standing rules'], was: ['Allow rules'] }),
  e('autonomy.block-rules', 'Never allow', 'privacy', { tier: 'more', key: 'autoReview.blockInstructions', kw: ['standing rules'], was: ['Block rules'] }),
  e('autonomy.standing', 'Standing permissions', 'privacy', { scope: 'bot', ios: true, kw: ['always allow', 'tools'] }),
  e('autonomy.trusted-domains', 'Trusted sites', 'privacy', { key: 'trustedDomains', ios: true, was: ['Trusted domains'], kw: ['sites', 'web fetch', 'allowlist'] }),
  e('autonomy.skip-permissions', 'Chats acting on their own', 'privacy', { tier: 'more', scope: 'bot', kw: ['bypass', 'skip permissions', 'never asks'], was: ['Skip permissions by Bot', 'Bots that never ask'] }),
  e('autonomy.resume', 'Unfinished work', 'bots', { scope: 'mac', kw: ['crash', 'recovery', 'restart'], was: ['Resume interrupted work on launch'] }),
  ...SETTINGS_SURFACES.map(([s, label]) => e(`autonomy.mode.${s}`, label, 'privacy', { g: 'approvals', scope: 'bot', key: `approvalModes.${s}`, kw: ['approval mode', 'per-action'] })),

  // Apps
  e('apps.search', 'Search apps and plugins', 'connections'),
  e('apps.list', 'Apps', 'connections', { ios: true, kw: ['accounts', 'google', 'mcp', 'integrations'], was: ['Plugins'] }),
  e('apps.add-server', 'Add a custom app', 'connections', { kw: ['mcp', 'connect', 'server'], was: ['Add server'] }),
  e('apps.plugins', 'Built-in features', 'connections', { kw: ['packages', 'built in', 'plugins'], was: ['Plugins'] }),
  e('apps.skills', 'Skills', 'connections', { kw: ['prompts', 'instructions'] }),
  e('apps.add-skill', 'Add skill', 'connections'),
  e('apps.engines', 'Engines', 'advanced/engines', { tier: 'dev', kw: ['capabilities', 'providers', 'implementation'] }),
  e('apps.catalog', 'Get more plugins', 'advanced/engines', { tier: 'dev', kw: ['install', 'catalog', 'url'] }),
  e('apps.unsigned', 'Allow unsigned plugins', 'advanced/engines', { tier: 'dev', key: 'allowUnsignedPlugins', kw: ['signature', 'signed', 'third-party', 'install'] }),
  e('apps.used-by', 'Used by', 'connections', { g: 'detail', scope: 'bot', cond: true, kw: ['which bots'] }),
  e('apps.tools', 'What it can do', 'connections', { g: 'detail', scope: 'bot', cond: true, kw: ['tool policy', 'allow', 'ask', 'block'] }),
  e('apps.plugin-admin', 'Plugin availability and source', 'connections', { g: 'detail', cond: true, kw: ['remove', 'update', 'whole app'] }),
  e('apps.notify', 'Phone notifications', 'connections', { g: 'detail', cond: true, kw: ['ntfy', 'topic', 'push'] }),
  e('apps.memory-io', 'Export and import memories', 'memory', { g: 'detail', cond: true, kw: ['jsonl', 'backup'] }),
  e('apps.view.backup', 'Backups', 'privacy', { g: 'detail', cond: true, kw: ['snapshots', 'encryption', 'restore'] }),
  e('apps.view.briefings', 'Briefings', 'bots', { kw: ['meeting cards', 'before meetings'] }),
  e('apps.view.boathouse-browser', 'Boathouse browser', 'connections', { g: 'detail', cond: true, kw: ['browser', 'chrome', 'window', 'take over', 'idle'] }),
  e('apps.view.chromectl', 'Chrome connection', 'connections', { g: 'detail', cond: true, kw: ['extension', 'browser'] }),
  e('apps.view.claude-code', 'Claude Code', 'connections', { g: 'detail', cond: true, kw: ['repos', 'sessions', 'limits'] }),
  e('apps.view.google', 'Google accounts', 'connections', { g: 'detail', cond: true, kw: ['gmail', 'calendar', 'oauth'], was: ['Google Workspace'] }),
  e('apps.view.imessage', 'Messages', 'connections', { g: 'detail', cond: true, kw: ['imessage', 'recipients'] }),
  e('apps.view.meetings', 'Meetings', 'connections', { g: 'detail', cond: true, kw: ['notes', 'overlay', 'microphone', 'shortcuts'] }),
  e('apps.view.vault', 'Secrets', 'privacy', { g: 'detail', cond: true, kw: ['vault', 'passwords', '1password'] }),

  // Devices
  e('devices.paired', 'Paired devices', 'connections', { kw: ['phone', 'revoke'] }),
  e('devices.pair-phone', 'Pair a phone', 'connections', { scope: 'mac', kw: ['tailscale', 'qr', 'code'] }),
  e('devices.pair-home', 'Connect to another Boathouse', 'connections', { scope: 'mac', kw: ['remote server', 'home'], was: ['Pair this computer with a home device'] }),
  e('devices.phone-access', 'Phone access', 'advanced/server', { scope: 'mac', tier: 'dev', cond: true, kw: ['tailscale', 'bind'] }),
  e('devices.capture', 'Browser & Mac capture', 'advanced/server', { tier: 'dev', kw: ['token', 'extension'] }),

  // Voice (the Voice page hosts dictation and instant commands; the notch rows live on Appearance)
  e('voice.dictation-key', 'Dictate in a chat', 'voice', { g: 'voice', scope: 'mac', kw: ['hold fn', 'composer', 'shortcut'], was: ['Dictation'] }),
  e('voice.sidebar-key', 'Hide the sidebar', 'voice', { g: 'voice', scope: 'mac', kw: ['command backslash', 'sidebar', 'rail', 'hide', 'shortcut'] }),
  e('voice.thread-keys', 'New tab and close tab', 'voice', { g: 'voice', scope: 'mac', kw: ['command t', 'command w', 'close tab', 'new tab', 'new thread', 'archive', 'shortcut'] }),
  e('voice.voice', 'Voice', 'voice', { g: 'voice', scope: 'mac', key: 'voice.openaiVoice', kw: ['speech', 'sample', 'say'] }),
  e('voice.speed', 'Speaking speed', 'voice', { g: 'voice', scope: 'mac', key: 'voice.speechWpm', kw: ['wpm', 'rate', 'talk speed'], was: ['Live voice speed'] }),
  e('voice.model', 'Spoken replies', 'voice', { tier: 'dev', g: 'voice', scope: 'mac', key: 'voice.voiceModel', kw: ['fast', 'same as the bot', 'model'], was: ['Spoken replies model'] }),
  e('voice.wake', 'Wake word', 'voice', { g: 'voice', scope: 'mac', key: 'voice.wake', kw: ['hey boathouse', 'hands free'] }),
  e('voice.on-device', 'Keep my speech on this Mac', 'voice', { tier: 'more', g: 'voice', scope: 'mac', key: 'voice.transcriber', kw: ['apple', 'local', 'transcription'], was: ['On-device transcription'] }),
  e('voice.mic', 'Microphone', 'voice', { g: 'voice', scope: 'mac', kw: ['permission', 'access'] }),
  e('voice.stt-engine', 'Dictation engine', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.stt', kw: ['whisper', 'openai', 'transcription'] }),
  e('voice.transcriber', 'Local transcription model', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', cond: true, kw: ['whisper.cpp', 'model size', 'homebrew'] }),
  e('voice.setup-key', 'Dictation setup', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', cond: true, kw: ['openai key'] }),
  e('voice.shortcut', 'Open voice shortcut', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.shortcut', kw: ['fn', 'hotkey'] }),
  e('voice.ptt', 'Push-to-talk', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.pttShortcut', kw: ['input monitoring', 'fn'] }),
  e('voice.tts-engine', 'Spoken reply engine', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.tts', kw: ['macos voice', 'openai'] }),
  e('voice.pause', 'Pause before done', 'advanced/engines', { g: 'engines', scope: 'mac', tier: 'dev', key: 'voice.vadSilenceMs', kw: ['silence', 'vad'] }),
  e('voice.dictate', 'Dictate anywhere', 'voice', { g: 'dictate', scope: 'mac', cond: true, kw: ['paste', 'any app'] }),
  e('voice.dictate-shortcut', 'Dictate anywhere shortcut', 'voice', { g: 'dictate', scope: 'mac', cond: true, kw: ['hotkey'] }),
  e('voice.dictate-ax', 'Allow pasting into other apps', 'voice', { g: 'dictate', scope: 'mac', cond: true, kw: ['permission', 'accessibility'], was: ['Accessibility (Dictate anywhere)'] }),
  e('voice.commands', 'Instant commands', 'voice', { g: 'commands', scope: 'mac', cond: true, kw: ['hold fn', 'open app', 'no model'] }),
  e('voice.commands-fn', 'Allow the fn key', 'voice', { g: 'commands', scope: 'mac', cond: true, kw: ['input monitoring'], was: ['Needs the fn key'] }),
  e('voice.commands-search', 'Search destination', 'voice', { g: 'commands', scope: 'mac', cond: true, kw: ['google', 'duckduckgo'] }),
  e('voice.commands-list', 'Commands', 'voice', { g: 'commands', scope: 'mac', cond: true }),
  e('voice.commands-speech', 'Where speech goes', 'voice', { g: 'commands', scope: 'mac', cond: true, kw: ['privacy'] }),
  e('voice.commands-ax', 'Allow window and music control', 'voice', { g: 'commands', scope: 'mac', cond: true, kw: ['permission', 'accessibility'], was: ['Accessibility (Instant commands)'] }),
  e('voice.notch', 'Show Bots in the menu bar', 'general', { g: 'notch', scope: 'mac', cond: true, kw: ['notch', 'pill', 'menu bar', 'crew', 'rowers'] }),
  e('voice.notch-fullscreen', 'Hide in full screen', 'general', { g: 'notch', scope: 'mac', cond: true }),
  e('voice.notch-other', 'Other displays', 'general', { g: 'notch', scope: 'mac', cond: true, kw: ['no notch'] }),
  e('voice.notch-display', 'Display', 'general', { g: 'notch', scope: 'mac', cond: true, kw: ['screen', 'monitor'] }),

  // Routines
  e('routines.recovery', 'Interrupted work', 'bots', { cond: true, kw: ['resume', 'crash'] }),
  e('routines.add', 'Add a routine', 'bots', { kw: ['schedule', 'cron', 'repeat'] }),
  e('routines.list', 'Routines', 'bots', { scope: 'bot', kw: ['scheduled', 'tasks'], was: ['Tasks'] }),
  e('insight.jobs', 'Saved jobs', 'bots', { kw: ['jobs', 'saved prompts', 'run', 'rerun'] }),
  e('routines.proactive', 'Check-ins', 'bots', { kw: ['inbox', 'mail', 'calendar'], was: ['Proactive check-ins'] }),
  e('routines.proactive-every', 'Check every', 'bots', { kw: ['hours', 'interval'] }),
  e('routines.proactive-schema', 'Check-in options', 'bots', { cond: true }),
  e('routines.run-now', 'Run a check now', 'advanced/logs', { tier: 'dev', kw: ['sweep'] }),

  // Models (the Models page; per-Bot models live on Bots)
  e('models.default', 'Main model', 'models', { scope: 'bot', key: 'model', kw: ['llm', 'claude', 'gpt'] }),
  e('models.reviewer', 'Background model', 'models', { key: 'reviewerModel', kw: ['cheap model', 'quick checks', 'titles', 'auto approval', 'safety check', 'risky actions', 'reviewer'], was: ['Safety check model', 'Reviewer', 'Reviewer model', 'Activity line model', 'Quick checks', 'Quick check model'] }),
  e('models.activity', 'Show what the Bot is doing', 'general', { key: 'activity.enabled', kw: ['status', 'progress'], was: ['Live activity line'] }),
  e('models.effort', 'Thinking effort', 'models', { tier: 'more', key: 'effort', kw: ['thinking', 'reasoning', 'effort'], was: ['Effort'] }),
  e('models.per-bot', 'Bot models', 'bots', { scope: 'bot', kw: ['override', 'model per bot'], was: ['Per Bot'] }),
  e('models.save-long-replies', 'Save long replies as files', 'memory', { cond: true, kw: ['autosave', 'library'] }),
  e('models.chatgpt-plan', 'ChatGPT plan', 'models', { kw: ['subscription', 'sign in', 'openai'] }),
  e('models.plan-fallback', 'If my ChatGPT plan runs out', 'models', { key: 'planFallback', cond: true, kw: ['api key', 'chatgpt', 'plan fallback'], was: ['When my ChatGPT plan runs out, use my API key', 'Never use my API key while signed in', 'Plan fallback', 'ChatGPT plan only'] }),
  e('models.claude-plan', 'Claude plan', 'models', { cond: true, kw: ['claude code', 'subscription', 'cli'], was: ['Claude plan (CLI)'] }),
  e('models.fallback', 'Backup model', 'models', { tier: 'dev', key: 'fallbackModel', kw: ['fallback model', 'outage', 'overloaded', 'failover'], was: ['Fallback model'] }),
  e('models.model-details', 'Model details', 'advanced/engines', { tier: 'dev', key: 'modelOverrides', kw: ['context window', 'vision', 'price', 'reasoning', 'override'] }),
  e('models.custom-providers', 'Add another provider', 'models', { cond: true, kw: ['openai compatible', 'openrouter', 'groq', 'together', 'base url', 'address', 'custom endpoint', 'lm studio', 'ollama'], was: ['Add provider'] }),
  e('models.providers', 'Connect', 'models', { kw: ['api key', 'anthropic', 'openai', 'fireworks', 'providers'], was: ['Providers'] }),
  e('models.local-backend', 'Models on this Mac', 'advanced/engines', { tier: 'dev', kw: ['llama', 'ollama', 'openai compatible', 'local backend'], was: ['Local backend'] }),

  // Usage (the Usage page: spend and spending caps)
  e('usage.range', 'Range', 'usage', { scope: 'mac', kw: ['days', 'period'] }),
  e('usage.today', 'Today', 'usage', { kw: ['spend', 'cost'] }),
  e('usage.chart', 'Daily spend', 'usage', { cond: true, kw: ['chart', 'history'] }),
  e('usage.by-bot', 'Spend by Bot', 'usage', { cond: true }),
  e('usage.by-source', 'Where it goes', 'usage', { cond: true, kw: ['feature', 'source', 'chat', 'memory'], was: ['Spend by source'] }),
  e('usage.by-model', 'Spend by model', 'usage', { cond: true, kw: ['main', 'background', 'maker'] }),
  e('usage.by-route', 'Paid with', 'usage', { cond: true, kw: ['plan', 'api key', 'included', 'billing'] }),
  e('usage.details', 'Usage details', 'usage', { cond: true, kw: ['tokens', 'breakdown'] }),
  e('usage.cap-per-bot', 'Each Bot, per day', 'usage', { key: 'budget.dailyUsdPerBot', kw: ['daily cap', 'limit', 'budget'], was: ['Limits', 'Per Bot (USD)'] }),
  e('usage.cap-total', 'All Bots, per day', 'usage', { key: 'budget.dailyUsdTotal', kw: ['daily cap', 'limit', 'budget'], was: ['All Bots (USD)', 'Spending caps'] }),
  e('usage.cap-provider', 'Per provider caps', 'usage', { tier: 'dev', key: 'budget.perProvider' }),
  e('usage.cap-feature', 'Per feature caps', 'usage', { tier: 'dev', key: 'budget.perFeature' }),
  e('usage.hard-stop', 'Stop at the limit', 'usage', { key: 'budget.hardStop', kw: ['hard stop'], was: ['Stop calls at the limit'] }),

  // Health (System)
  e('health.checklist', 'Bot computer checklist', 'general', { cond: true, scope: 'mac', kw: ['docker', 'runtime', 'image', 'phone access'], was: ['System'] }),
  e('health.attention', 'Needs attention', 'general', { cond: true, kw: ['errors', 'failed', 'problems', 'health'] }),
  e('health.server', 'Server', 'advanced/server', { tier: 'dev', scope: 'mac', kw: ['remote', 'url', 'token', 'local'], was: ['Server'] }),
  e('health.kill-switch', 'Stop all', 'privacy', { kw: ['halt', 'resume', 'kill switch'] }),
  e('health.local-exec', 'Commands on this Mac', 'privacy', { scope: 'mac', kw: ['commands', 'run on this mac'], was: ['Local execution'] }),
  e('health.webhooks', 'Let other apps start routines', 'bots', { tier: 'more', key: 'allowWebhooks', kw: ['webhook', 'web link'], was: ['Incoming webhooks'] }),

  // Memory
  e('memory.bot', 'Bot', 'memory', { scope: 'mac', cond: true }),
  e('memory.search', 'Search memories', 'memory', { scope: 'mac', cond: true }),
  e('memory.this-bot', 'This Bot memories', 'memory', { scope: 'bot', cond: true, kw: ['remember', 'edit', 'delete'] }),
  e('memory.shared', 'Shared memories', 'memory', { cond: true, kw: ['about you', 'owner'] }),
  e('memory.corrections', 'Corrections', 'memory', { scope: 'bot', cond: true, kw: ['learned', 'feedback'] }),
  e('memory.conflicts', 'Conflicts', 'memory', { cond: true, kw: ['contradiction', 'superseded'] }),
  e('memory.summaries', 'Summaries', 'memory', { cond: true }),
  e('memory.search-model', 'Search model', 'memory', { tier: 'dev', cond: true, kw: ['embedding', 'retrieval'] }),

  // Activity
  e('activity.bot-messages', 'Bot messages', 'privacy', { cond: true, kw: ['bot to bot'] }),
  e('activity.feed', 'Activity', 'privacy', { kw: ['audit', 'undo', 'log'] }),

  // Computer
  e('computer.runtime', 'Bot computers run in', 'advanced/computer', { cond: true, kw: ['docker', 'apple container', 'sandbox'] }),
  e('computer.boxes', 'Bot computers', 'advanced/computer', { scope: 'bot', cond: true, kw: ['memory limit', 'dock', 'snapshot', 'reset', 'update'] }),
  e('computer.unused-storage', 'Unused storage', 'advanced/computer', { cond: true, kw: ['clean up', 'volumes'] }),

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
  e('loop.log', 'Loop log', 'advanced/logs', { kw: ['agent loop', 'debug'] }),
  e('loop.errors', 'Recent errors', 'advanced/logs', { kw: ['crashes'] }),

  // Raw health
  e('rawhealth.summary', 'Raw health', 'advanced/logs', { kw: ['crashes', 'failed wakes', 'stuck jobs'] }),
  e('rawhealth.errors', 'Errors by surface', 'advanced/logs'),
  e('rawhealth.digest', 'Tell me when things keep failing', 'advanced/logs', { key: 'healthDigest.enabled', kw: ['daily digest'] }),
  e('rawhealth.digest-threshold', 'Failures needed', 'advanced/logs', { key: 'healthDigest.threshold' }),
]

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
