/**
 * Every settings row the desktop shows, one entry each. Metadata only: pages stay hand-written and tag each row
 * with `data-setting="<id>"`. It drives search, deep links, tier gating and the "every id renders once" test.
 * `section` is the Settings page the row lives on (the settings consolidation plan §4.3); ids keep the prefix of the page they came from.
 */

import type { SettingsPageId } from './settingsNames.js'

export type SettingsScope = 'account' | 'bot' | 'mac' | 'device'
/** everyday: always shown. more: shown under the page's collapsed "More" group. dev: Dev mode only. */
export type SettingsTier = 'everyday' | 'more' | 'dev'
export type SettingsPlatform = 'mac' | 'ios'
/** A Settings page, or the Bot editor (`bot/<tab>`): a row that moved onto a Bot points there. */
export type SettingsTarget = SettingsPageId | `bot/${string}`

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
  /** Only a Mac can do it: not shown, and not found by search, elsewhere. */
  macOnly?: boolean
}

type Opt = { g?: string; kw?: string[]; was?: string[]; scope?: SettingsScope; key?: string; tier?: SettingsTier; ios?: true; cond?: true; mac?: true }

/** Pages that only exist in Dev mode: every row on them is dev tier unless it says otherwise. */
const DEV_PAGES = new Set(['computer', 'context', 'limits', 'loop', 'rawhealth', 'diagnostics'])

const e = (id: string, label: string, target: SettingsTarget, o: Opt = {}): SettingsEntry => {
  const prefix = id.slice(0, id.indexOf('.'))
  return {
    id, section: target, ...(o.g ? { group: o.g } : {}), label, keywords: o.kw ?? [], retired: o.was ?? [],
    scope: o.scope ?? 'account', ...(o.key ? { key: o.key } : {}),
    tier: o.tier ?? (DEV_PAGES.has(prefix) ? 'dev' : 'everyday'),
    platforms: o.ios ? ['mac', 'ios'] : ['mac'],
    target, ...(o.cond ? { conditional: true } : {}), ...(o.mac ? { macOnly: true } : {}),
  }
}

/** The ten approval surfaces (SURFACES in index.ts; a test keeps these in step). */
export const SETTINGS_SURFACES = [
  ['host_shell', 'Run a command on your local computer'], ['host_read', 'Read files on your local computer'], ['host_write', 'Write files on your local computer'],
  ['box_shell', "Run a command on the Bot's computer"], ['automation_write', 'Create or change a routine'], ['subagent', 'Start a helper'],
  ['outbound', 'Send or share something outside Tabs'], ['writes', 'Use a connected app'], ['computer', "Operate the Bot's screen"], ['browser', 'Use the Tabs browser'],
] as const

/** Context page number fields (FIELDS in desktop lib/context.ts; a desktop test keeps these in step). */
export const SETTINGS_CONTEXT_FIELDS = [
  ['ownWakeLines', 'Own memory at wake'], ['sharedWakeLines', 'Shared memory at wake'], ['filesInlineTokens', 'Files shown inline'], ['spillChars', 'Long tool output'],
  ['clearTrigger', 'Clear old tool results at'], ['clearKeep', 'Keep latest'], ['clearAtLeast', 'Clear at least'], ['heartbeatExchanges', 'Heartbeat memory'],
] as const

export const SETTINGS_REGISTRY: readonly SettingsEntry[] = [
  // General
  e('general.notifications', 'Phone alerts', 'notifications', { key: 'budget.ntfy', ios: true, kw: ['phone notifications', 'topic', 'send test', 'phone', 'ntfy', 'push', 'alerts'], was: ['Phone notifications'] }),
  e('general.quiet-hours', 'Quiet hours', 'notifications', { kw: ['do not disturb', 'dnd', 'night', 'sleep', 'phone', 'push', 'notifications', 'alerts', 'mute'] }),
  e('general.phone-setup', 'Set up your phone', 'notifications', { was: ['Set up phone alerts'], kw: ['ntfy', 'topic', 'send test', 'notifications', 'push', 'iphone', 'android'] }),
  e('general.keep-awake', 'Keep this Mac awake while work runs', 'general', { scope: 'mac', key: 'keepAwake', kw: ['sleep', 'caffeinate', 'power', 'suspend', 'runs'] }),
  e('general.hold-to-quit', 'Warn before quitting', 'general', { mac: true, scope: 'mac', key: 'warnBeforeQuit', kw: ['quit', 'hold to quit', 'hold command q', 'confirm', 'double press', 'command q'], was: ['Hold ⌘Q to quit', 'Quit shortcut'] }),
  e('general.power-profile', 'Power profile', 'general', { scope: 'mac', key: 'powerProfile', kw: ['battery saver', 'balanced', 'performance', 'indexing', 'battery', 'background'] }),
  e('general.pause-locked', 'Pause background work when locked', 'general', { mac: true, scope: 'mac', key: 'pauseWhenLocked', kw: ['lock screen', 'indexing', 'background', 'power'] }),
  e('general.pause-low-power', 'Pause background work in Low Power Mode', 'general', { mac: true, scope: 'mac', key: 'pauseWhenLowPower', kw: ['low power', 'indexing', 'background', 'power', 'battery'] }),
  e('general.provider-check', 'Refresh sign-in status every', 'coding', { scope: 'mac', key: 'providerCheckMinutes', kw: ['provider health', 'claude', 'codex', 'cli', 'sign in', 'interval', 'background', 'power profile'], was: ['Check coding engines every'] }),
  e('general.timezone', 'Timezone', 'general', { key: 'timezone', kw: ['time zone', 'clock'] }),
  e('general.browser', 'Browser', 'browser', { scope: 'mac', kw: ['boathouse browser', 'window', 'take over', 'idle', 'import from chrome', 'cookies', 'logins', 'bookmarks', 'favorites', 'history', 'remove imported', 'import again', 'address bar'], was: ['Tabs browser'] }),
  e('general.bot-browser', "Bots' browser", 'browser', { scope: 'mac', cond: true, kw: ['window', 'hidden', 'visible', 'where it runs', 'cloud', 'server', 'dev servers', 'port forwarding', 'terminal', 'phone watch', 'phone control', 'address', 'idle', 'browsers at once', 'take over'] }),
  e('general.browser-import', 'Import from Chrome', 'browser', { scope: 'mac', kw: ['bookmarks', 'favorites', 'cookies', 'logins', 'history', 'passwords', 'chrome', 'import again', 'remove imported'] }),
  e('general.browser-profiles', 'Profiles', 'browser', { scope: 'mac', kw: ['private', 'incognito', 'cookies', 'sessions', 'accounts', 'work', 'personal', 'default profile', 'clear cookies', 'new window'] }),
  e('general.browser-passwords', 'Autofill passwords', 'browser', { was: ['Saved passwords'], scope: 'mac', kw: ['autofill', 'key', 'remove', 'chrome'] }),
  e('general.browser-history', 'Browsing history', 'browser', { scope: 'mac', kw: ['clear', 'address bar', 'suggestions'] }),
  e('general.browser-downloads', 'Downloads', 'browser', { scope: 'mac', kw: ['ask where to save', 'save as', 'location', 'folder', 'always open', 'file type', 'pause', 'downloads page'] }),
  e('general.browser-tabs-on', 'Bot tabs open on', 'browser', { scope: 'mac', kw: ['computer', 'device', 'laptop', 'which app', 'cloud', 'server', 'most recently used', 'where bots browse'] }),
  e('general.browser-shared', 'Logins for Bots', 'browser', { scope: 'mac', kw: ['chrome logins', 'cookies', 'login', 'revoke', 'hand to', 'stop sharing', 'copy logins', 'sign out', 'passwords', 'cloud', 'server'], was: ['Shared with Bots', 'Logins', 'Chrome logins'] }),
  e('general.browser-sites', 'Site permissions', 'browser', { scope: 'mac', kw: ['camera', 'microphone', 'location', 'geolocation', 'notifications', 'clipboard', 'allow', 'block', 'site settings'] }),
  e('general.dev-mode', 'Dev mode', 'labs', { scope: 'mac', kw: ['advanced', 'technical', 'developer'], was: ['Tweaker', 'Advanced mode'] }),
  e('general.setup', 'Get started', 'general', { scope: 'mac', kw: ['onboarding', 'set up again', 'run setup again', 'welcome', 'welcome page', 'setup', 'import from chrome', 'connect a model', 'first bot'] }),

  // Appearance
  e('appearance.theme', 'Mode', 'appearance', { was: ['Theme'], key: 'theme', kw: ['dark', 'light', 'colors'] }),
  e('appearance.theme-light', 'Light theme', 'appearance', { key: 'themeLight', kw: ['light', 'system', 'pair', 'mode', 'colors'] }),
  e('appearance.custom-themes', 'Custom themes', 'appearance', { key: 'customThemes', kw: ['create theme', 'import', 'vscode', 'vs code', 'css', 'editor', 'export', 'colors'] }),
  e('appearance.community-themes', 'Community themes', 'appearance', { kw: ['open vsx', 'vs code', 'extensions', 'marketplace', 'search', 'install', 'popular', 'download', 'colors'] }),
  e('appearance.environment-themes', 'Themes on this computer', 'appearance', { scope: 'mac', kw: ['environment theme', 'tabs theme', 'themes folder', 'background image', 'follow', 'duplicate', 'publish', 'agent', 'restyle', 'colors'] }),
  e('appearance.theme-dark', 'Dark theme', 'appearance', { key: 'themeDark', kw: ['dark', 'system', 'pair', 'mode', 'colors'] }),
  e('appearance.liquid-glass', 'Liquid Glass', 'appearance', { key: 'liquidGlass', kw: ['glass', 'frosted', 'transparent', 'blur', 'vibrancy', 'translucent', 'messages'] }),
  e('appearance.glass-opacity', 'Glass opacity', 'appearance', { key: 'glassOpacity', cond: true, kw: ['transparency', 'opacity', 'frosted', 'glass'] }),
  e('appearance.contrast', 'Contrast', 'appearance', { key: 'contrast', kw: ['accessibility', 'increase contrast', 'text', 'borders', 'legibility', 'low vision', 'dim'] }),
  e('appearance.panel-animation', 'Animation length', 'appearance', { was: ['Panel animations'], key: 'panelAnimation', kw: ['animation', 'motion', 'speed', 'duration', 'sidebar', 'slide', 'reduce motion'] }),
  e('general.search-engine', 'Search engine', 'browser', { key: 'searchEngine', kw: ['instant commands', 'search destination', 'google', 'duckduckgo', 'bing', 'brave', 'browser', 'address bar', 'web'], was: ['Search destination'] }),
  e('general.search-template', 'Custom search address', 'browser', { key: 'searchTemplate', cond: true, kw: ['search engine', 'template', 'custom', '%s', 'address bar', 'browser'] }),
  e('general.search-suggestions', 'Search suggestions', 'browser', { key: 'searchSuggestions', kw: ['autocomplete', 'address bar', 'omnibox', 'suggest', 'privacy', 'browser'] }),
  e('general.show-home-button', 'Show home button', 'browser', { key: 'showHomeButton', kw: ['home', 'toolbar', 'browser', 'chrome', 'address bar'] }),
  e('general.homepage', 'Home page', 'browser', { key: 'homepage', cond: true, kw: ['home', 'start page', 'new tab', 'browser', 'chrome'] }),
  e('general.show-full-urls', 'Always show full URLs', 'browser', { key: 'showFullUrls', kw: ['address bar', 'omnibox', 'url', 'path', 'https', 'browser'] }),
  e('general.auto-float-preview', 'Float the page when the panel is hidden', 'browser', { key: 'autoFloatPreview', kw: ['mini player', 'picture in picture', 'float', 'preview', 'browser', 'bot tab', 'over chat'], was: ['Auto-show floating preview'] }),
  e('general.agent-pages', 'Show pages agents open', 'browser', { key: 'agentPages', kw: ['browser', 'bot page', 'coding session', 'preview', 'beside', 'floating', 'pop up'] }),
  e('general.show-bookmarks-bar', 'Always show bookmarks bar', 'browser', { key: 'showBookmarksBar', kw: ['bookmarks', 'favorites', 'toolbar', 'bar', 'browser', 'chrome'] }),
  e('general.memory-saver', 'Memory Saver', 'browser', { key: 'memorySaver', kw: ['memory', 'discard', 'inactive tabs', 'sleep', 'performance', 'ram', 'browser', 'chrome'] }),
  e('general.memory-saver-minutes', 'Free up tabs after', 'browser', { key: 'memorySaverMinutes', cond: true, kw: ['memory saver', 'inactive', 'discard', 'timer', 'hours', 'minutes', 'browser'] }),
  e('general.open-links-in', 'Open links in', 'browser', { key: 'openLinksIn', kw: ['chat links', 'terminal links', 'system browser', 'in-app tab', 'default browser', 'link target'] }),
  e('general.default-browser', 'Default web browser', 'browser', { mac: true, scope: 'mac', kw: ['make default', 'http', 'https', 'links from other apps', 'html files'] }),
  e('general.passkeys', 'Passkeys', 'browser', { scope: 'mac', cond: true, kw: ['passkey', 'touch id', 'fingerprint', 'pin', 'webauthn', 'security key', 'sign in'] }),
  e('general.browser-zoom', 'Default page zoom', 'browser', { key: 'browserZoom', kw: ['zoom', 'magnify', 'page size', 'text size', 'percent', 'browser', '125%', '150%'] }),
  e('general.browser-recording-fps', 'Screen recording frame rate', 'browser', { key: 'browserRecordingFps', kw: ['record', 'recording', 'video', 'mp4', 'webm', 'fps', 'screen', 'browser'] }),
  e('general.browser-recording-overlays', 'Show keys and clicks in recordings', 'browser', { key: 'browserRecordingOverlays', kw: ['record', 'recording', 'video', 'overlay', 'keys', 'mouse', 'clicks', 'password', 'browser'] }),
  e('general.browser-device', 'Default device size', 'browser', { key: 'browserDevice', kw: ['device toolbar', 'viewport', 'responsive', 'phone', 'tablet', 'iphone', 'ipad', 'size', 'browser'] }),
  e('general.browser-appearance', 'Default page appearance', 'browser', { key: 'browserAppearance', kw: ['dark', 'light', 'prefers-color-scheme', 'color scheme', 'page theme', 'browser'] }),
  e('general.browser-artifacts-days', 'Keep page captures and recordings for', 'data', { was: ['Keep page captures for', 'Keep your page captures for'], key: 'browserArtifactsAfterDays', kw: ['screenshot', 'capture', 'recording', 'video', 'retention', 'days', 'browser-artifacts', 'storage', 'cleanup', 'browser'] }),
  // Voice
  e('voice.transcribe-with', 'Transcribe with', 'voice', { scope: 'mac', kw: ['dictation', 'speech', 'whisper', 'openai', 'engine', 'local', 'microphone', 'mic'] }),
  e('voice.language', 'Spoken language', 'voice', { was: ['Language'], key: 'voiceLanguage', kw: ['dictation', 'speech', 'auto', 'detect', 'english', 'multilingual', 'translate'] }),
  e('voice.models', 'Speech models', 'voice', { scope: 'mac', kw: ['whisper', 'download', 'use existing', 'handy', 'hugging face', 'local model', 'language', 'filter', 'link', 'file'] }),
  e('voice.device', 'Run speech recognition on', 'voice', { key: 'voiceDevice', kw: ['gpu', 'cpu', 'auto', 'metal', 'hardware', 'recognition', 'whisper'] }),
  e('voice.idle-unload', 'Unload the speech model when idle', 'voice', { key: 'voiceIdleUnload', kw: ['memory', 'ram', 'idle', 'timeout', 'never', 'immediately', 'unload now', 'free'] }),
  e('voice.live', 'Live call transcription', 'voice', { key: 'voiceLive', kw: ['realtime', 'socket', 'openai', 'gpt-live-transcribe', 'call', 'talk', 'phone', 'apple', 'on-device', 'unverified'] }),
  e('voice.streaming', 'Streaming transcription', 'voice', { key: 'voiceStreaming', kw: ['live', 'partial', 'while recording', 'dictation', 'interim', 'recognition'] }),
  e('voice.apple-locale', 'Apple speech language', 'voice', { mac: true, scope: 'mac', cond: true, kw: ['apple', 'on-device', 'speechanalyzer', 'language', 'locale', 'download', 'prepare', 'dictation', 'macos 26'] }),
  e('voice.restart-audio', 'Restart the audio service', 'voice', { scope: 'mac', cond: true, kw: ['microphone', 'mic', 'stuck', 'no sound', 'audio', 'chromium', 'reset', 'silent'] }),
  e('voice.dictate', 'Dictate anywhere', 'voice', { mac: true, scope: 'mac', cond: true, kw: ['dictation', 'paste', 'other apps', 'global', 'shortcut', 'accessibility', 'speak', 'type for me'] }),
  e('voice.dictate-shortcut', 'Dictate anywhere shortcut', 'voice', { mac: true, scope: 'mac', cond: true, kw: ['dictation', 'global shortcut', 'keys', 'chord'] }),
  e('voice.commands', 'Instant commands', 'voice', { mac: true, scope: 'mac', cond: true, kw: ['hold fn', 'voice commands', 'open app', 'move window', 'pause music', 'accessibility', 'no model'] }),
  e('voice.commands-search', 'Instant command search', 'voice', { mac: true, scope: 'mac', cond: true, kw: ['search for', 'engine', 'duckduckgo', 'google', 'voice search'] }),
  e('voice.talk-listen', 'Talk mode listening', 'voice', { key: 'talkListen', cond: true, kw: ['hands-free', 'push to talk', 'ptt', 'fn', 'globe', 'call', 'conversation', 'always', 'microphone'] }),
  e('voice.talk-voice', 'Spoken reply voice', 'voice', { mac: true, key: 'talkVoice', kw: ['talk', 'tts', 'say', 'siri', 'samantha', 'read aloud', 'speak', 'replies'] }),
  e('voice.talk-wpm', 'Speaking speed', 'voice', { key: 'talkWpm', kw: ['talk', 'tts', 'words per minute', 'wpm', 'faster', 'slower', 'rate', 'spoken'] }),
  e('voice.talk-silence', 'Pause that ends your turn', 'voice', { key: 'talkSilenceMs', kw: ['talk', 'silence', 'endpoint', 'vad', 'wait', 'milliseconds', 'pause', 'turn'] }),
  e('voice.talk-wake', 'Wake phrase "Hey Tabby"', 'voice', { mac: true, key: 'talkWake', kw: ['talk', 'wake word', 'hey tabby', 'hands-free', 'always listening', 'on-device', 'microphone'] }),
  e('appearance.panel-side', 'Panel side', 'appearance', { key: 'stageSide', kw: ['left', 'right', 'stage', 'tabs', 'panel', 'side'] }),
  e('appearance.bot-tool-calls', 'Tool calls in Bot chats', 'chat', { key: 'showBotToolCalls', kw: ['tools', 'hide', 'chat', 'commands', 'activity', 'transcript', 'compact', 'crew'], was: ['Show tool calls', 'Show tool calls in Bot chats'] }),
  e('chat.tool-call-filter', 'Zen mode', 'chat', { key: 'toolCallFilter', was: ['Tool calls to keep'], kw: ['zen', 'tools', 'hide successful', 'failures', 'errors only', 'transcript', 'compact'] }),
  e('chat.send-shortcut', 'Send shortcut', 'chat', { key: 'sendShortcut', kw: ['enter', 'cmd enter', 'ctrl enter', 'newline', 'composer', 'multiline'] }),
  e('chat.follow-up', 'Follow-ups while a reply runs', 'chat', { key: 'followUpDefault', kw: ['steer', 'queue', 'enter', 'busy', 'running', 'composer'] }),
  e('chat.subagent-click', 'Subagents and side chats', 'coding/sessions', { key: 'subagentClick', was: ['Opening subagents'], kw: ['side chat', 'side panel', 'main view', 'subagent', 'agent', 'child thread', 'tab', 'right panel', 'click', 'timeline', 'coding'] }),
  e('chat.resize-images', 'Resize images', 'chat', { key: 'resizeImages', kw: ['image', 'attachment', '2000 px', 'original', 'photo', 'composer'] }),
  e('chat.slash-skills', 'Skills in the slash menu', 'chat', { key: 'slashSkills', kw: ['skill', 'slash', 'command', 'composer'] }),
  e('chat.hidden-skills', 'Hidden skills', 'connections', { key: 'disabledSkills', kw: ['skill', 'hide', 'disable', 'dollar', 'picker', 'agent'] }),
  e('chat.open-last-message', 'Open chats at your last message', 'chat', { key: 'openAtLastMessage', kw: ['scroll', 'newest', 'bottom', 'open', 'thread'] }),
  e('chat.response-streaming', 'Show replies', 'chat', { was: ['Response streaming'], key: 'responseStreaming', kw: ['stream', 'paragraph', 'wait for full', 'reply', 'typing'] }),
  e('chat.composer-controls', 'Message box', 'chat', { key: 'composerControls', kw: ['composer', 'simple', 'model', 'mode', 'permissions', 'context', 'chips', 'minimal'] }),
  e('chat.rich-composer', 'Rich text composer', 'chat', { key: 'richComposer', kw: ['markdown', 'composer', 'live', 'formatting', 'list', 'code block', 'tiptap', 'wysiwyg'] }),
  e('chat.large-paste', 'Attach large pastes', 'chat', { key: 'largePasteAttach', kw: ['paste', 'attachment', 'long text', 'composer', '32 KiB'] }),
  e('chat.secret-paste', 'Protect pasted API keys', 'chat', { key: 'secretPasteGuard', kw: ['paste', 'api key', 'secret', 'vault', 'token', 'composer', 'chip'] }),
  e('appearance.code-tool-calls', 'Tool calls in coding sessions', 'chat', { key: 'showCodeToolCalls', was: ['Show tool calls in coding sessions'], kw: ['tools', 'hide', 'coding', 'claude code', 'codex', 'commands', 'work rows', 'transcript', 'compact'] }),
  e('appearance.code-theme', 'Coding session theme', 'appearance', { key: 'codeTheme', kw: ['theme', 'coding', 'claude code', 'codex', 'colors', 'colours', 'dark', 'light', 'session', 'appearance'] }),
  e('appearance.accent', 'Accent', 'appearance', { key: 'accent', kw: ['color', 'highlight'] }),
  e('appearance.font', 'Font', 'appearance', { key: 'fontFamily', kw: ['typeface', 'serif', 'mono'] }),
  e('appearance.text-size', 'Text size', 'appearance', { key: 'density', kw: ['density', 'compact', 'comfortable'] }),
  e('appearance.chat-width', 'Chat width', 'appearance', { key: 'chatWidth', kw: ['column', 'narrow', 'comfortable', 'wide', 'full', 'transcript', 'layout'] }),
  e('appearance.html-preview-width', 'HTML preview width', 'appearance', { key: 'htmlPreviewWidth', kw: ['preview', 'html', 'page', 'card', 'wide', 'full', 'match chat'] }),
  e('appearance.language', 'Language', 'general', { key: 'language', kw: ['interface language', 'locale', 'translation', 'english', 'pseudo', 'translate', 'region'] }),
  e('appearance.timestamp-format', 'Time format', 'general', { key: 'timestampFormat', kw: ['clock', '12-hour', '24-hour', 'am pm', 'timestamp', 'time', 'locale'] }),
  e('appearance.usage-shows', 'Usage bars show', 'usage', { key: 'usageShows', kw: ['plan', 'limits', 'remaining', 'left', 'used', 'consumed', 'quota', 'percent'] }),
  e('appearance.separate-fonts', 'Separate fonts', 'appearance', { key: 'separateFonts', kw: ['typography', 'monospace', 'prompt', 'code', 'terminal', 'font family'] }),
  e('appearance.prompt-font-size', 'Prompt text size', 'appearance', { key: 'promptFontSize', kw: ['composer', 'input', 'font size', 'typography', 'message box'] }),
  e('appearance.prompt-font-family', 'Prompt font', 'appearance', { key: 'promptFontFamily', cond: true, kw: ['composer', 'input', 'font family', 'typography'] }),
  e('appearance.code-font-size', 'Code text size', 'appearance', { key: 'codeFontSize', kw: ['code blocks', 'diff', 'file preview', 'font size', 'typography', 'monospace'] }),
  e('appearance.code-font-family', 'Code font', 'appearance', { key: 'codeFontFamily', kw: ['monospace', 'code blocks', 'diff', 'font family', 'typography', 'terminal'] }),
  e('appearance.terminal-font-family', 'Terminal font', 'appearance', { key: 'terminalFontFamily', cond: true, kw: ['monospace', 'shell', 'font family', 'typography'] }),
  e('appearance.font-smoothing', 'Smooth text', 'appearance', { mac: true, key: 'fontSmoothing', kw: ['antialiasing', 'font smoothing', 'thin', 'crisp', 'macos'] }),
  e('appearance.code-word-wrap', 'Wrap long code lines', 'coding/view', { key: 'codeWordWrap', kw: ['word wrap', 'code blocks', 'diff', 'file preview', 'horizontal scroll'] }),
  e('general.confirm-unpin', 'Confirm before unpinning', 'general', { key: 'confirmUnpin', kw: ['unpin', 'pinned', 'bot', 'site', 'session', 'ask first', 'confirmation', 'prompt'] }),
  e('general.confirm-archive', 'Confirm before archiving', 'general', { key: 'confirmArchive', kw: ['archive', 'settle', 'session', 'put away', 'ask first', 'confirmation', 'prompt'] }),
  e('general.confirm-delete', 'Confirm before deleting', 'general', { key: 'confirmDelete', kw: ['delete', 'bot', 'crew', 'ask first', 'confirmation', 'prompt', 'remove'] }),
  e('appearance.env-badge', 'Dev and Nightly marker', 'appearance', { key: 'envBadge', cond: true, kw: ['development build', 'nightly', 'version pill', 'artwork', 'icon', 'environment'] }),
  e('appearance.composer-context', 'Keep branch info visible', 'coding/sessions', { was: ['Keep composer context visible'], key: 'keepComposerContext', kw: ['branch', 'worktree', 'host', 'workspace', 'composer', 'coding', 'after the thread starts'] }),
  e('appearance.shared-panel-width', 'One panel width for all Bots', 'appearance', { key: 'sharedPanelWidth', kw: ['side panel', 'stage', 'resize', 'width', 'every bot'] }),
  e('chat.screen-reader', 'Screen reader announcements', 'chat', { key: 'screenReaderAnnouncements', kw: ['accessibility', 'voiceover', 'nvda', 'live region', 'aria', 'status', 'announce', 'steps'] }),
  e('chat.screen-reader-title', 'Screen reader window title', 'chat', { key: 'screenReaderWindowTitle', kw: ['accessibility', 'voiceover', 'window title', 'status', 'needs approval', 'taskbar'] }),
  e('appearance.dashboard-style', 'Page style', 'appearance', { key: 'dashboardStyle', kw: ['pages', 'generated ui'], was: ['Dashboard style', 'Style of pages a Bot builds'] }),

  // About (version and licenses)
  e('about.version', 'Version', 'about', { scope: 'mac', kw: ['build', 'release', 'app version', 'update'] }),
  e('about.update', 'Check for updates', 'about', { scope: 'mac', kw: ['download', 'install', 'restart', 'new version', 'release', 'latest'] }),
  e('about.channel', 'Update track', 'about', { scope: 'mac', key: 'updateChannel', kw: ['nightly', 'stable', 'beta', 'prerelease', 'channel', 'release track'] }),
  e('about.links', 'Privacy', 'about', { scope: 'mac', was: ['Welcome and privacy'], kw: ['privacy', 'data', 'phone', 'iphone', 'mobile app', 'ios'] }),
  e('about.cli', 'tabs command', 'about', { scope: 'mac', kw: ['terminal', 'command line', 'cli', 'path', 'shell', 'install', 'tabs .'] }),
  e('about.database', 'Database space', 'data', { scope: 'mac', kw: ['reclaim', 'compact', 'vacuum', 'storage', 'disk', 'size', 'maintenance', 'doctor'] }),
  e('about.old-tools', 'Delete old tool calls', 'data', { key: 'codeDeleteOldTools', kw: ['prune', 'history', 'storage', 'database', 'size', 'coding', 'cleanup'] }),
  e('about.licenses', 'Open source licenses', 'about', { scope: 'mac', kw: ['third party', 'notices', 'legal', 'mit', 'attribution'] }),

  // Autonomy
  e('autonomy.level', 'How much Bots do on their own', 'safety', { key: 'autonomy', ios: true, kw: ['autonomy level', 'ask first', 'review then act', 'act on its own', 'permissions'], was: ['Approvals', 'Permissions'] }),
  e('autonomy.override', 'Custom settings', 'safety', { key: 'autonomyOverride', cond: true, kw: ['manual', 'switches', 'set these myself'], was: ['Set these myself'] }), // shown once a per-area choice made the level Custom
  e('autonomy.danger', 'Always ask me before', 'safety', { key: 'assistant.danger', kw: ['danger', 'destructive', 'delete', 'purchase'] }),
  e('autonomy.allow-rules', 'Always allow', 'safety', { key: 'autoReview.allowInstructions', kw: ['standing rules'], was: ['Allow rules'] }),
  e('autonomy.block-rules', 'Never allow', 'safety', { key: 'autoReview.blockInstructions', kw: ['standing rules'], was: ['Block rules'] }),
  e('autonomy.standing', 'Always allowed', 'bot/permissions', { scope: 'bot', ios: true, kw: ['always allow', 'standing permissions', 'tools'] }),
  e('autonomy.trusted-domains', 'Trusted sites', 'safety', { key: 'trustedDomains', ios: true, was: ['Trusted domains'], kw: ['sites', 'web fetch', 'allowlist'] }),
  e('autonomy.skip-permissions', 'Permission mode', 'bot/permissions', { scope: 'bot', kw: ['chats acting on their own', 'ask first', 'act on its own', 'bypass', 'skip permissions', 'never asks'], was: ['Skip permissions by Bot', 'Bots that never ask'] }),
  e('autonomy.service', 'Keep running after quit', 'general', { scope: 'mac', kw: ['background service', 'launchd', 'login', 'quit', 'restart', 'survive'] }),
  e('autonomy.resume', 'Unfinished work', 'general', { scope: 'mac', kw: ['crash', 'recovery', 'restart'], was: ['Resume interrupted work on launch'] }),
  e('autonomy.retry', 'Try failed work again by itself', 'general', { kw: ['automatic retry', 'failed', 'failure', 'provider', 'overloaded', 'rate limit', 'coding sessions'] }),
  ...SETTINGS_SURFACES.map(([s, label]) => e(`autonomy.mode.${s}`, label, 'safety', { g: 'approvals', scope: 'bot', key: `approvalModes.${s}`, kw: ['approval mode', 'per-action'] })),

  // Apps
  e('apps.library-backup', 'Library backup', 'data', { cond: true, kw: ['google drive', 'backup', 'restore', 'files'] }),
  e('apps.cloud', 'Tabs Cloud', 'data', { cond: true, kw: ['sync', 'cloudflare', 'coding sessions', 'backup', 'computers'] }),
  e('apps.list', 'Connected', 'connections', { ios: true, kw: ['accounts', 'google', 'mcp'], was: ['Plugins', 'Apps'] }),
  e('integrations.list', 'Add a service', 'connections', { kw: ['slack', 'notion', 'linear', 'sentry', 'airtable', 'mcp', 'connect', 'sign in', 'accounts', 'services', 'integrations', 'github', 'gmail', 'suggested'], was: ['Integrations', 'Recommended'] }),
  e('apps.add-server', 'Add a custom server', 'connections', { kw: ['mcp', 'connect', 'server', 'custom', 'url'], was: ['Add server', 'Add a custom app'] }),
  e('apps.plugins', 'Built-in features', 'advanced/engines', { tier: 'dev', kw: ['packages', 'built in', 'plugins'], was: ['Plugins'] }),
  e('apps.skills', 'Skills', 'connections', { kw: ['add skill', 'prompts', 'instructions'], was: ['Add skill'] }),
  e('services.browser', 'Browser engine', 'browser', { was: ['Browser engine for Bots'], kw: ['service', 'capability', 'which browser', 'chrome', 'cloud', 'bots'] }),
  e('services.secrets', 'Secret storage', 'safety', { kw: ['service', 'capability', 'keychain', 'keyring', 'credential', 'encryption', 'vault'] }),
  e('apps.engines', 'Services', 'advanced', { kw: ['capabilities', 'providers', 'implementation'], was: ['Engines'] }),
  e('apps.catalog', 'Get more plugins', 'advanced/engines', { tier: 'dev', kw: ['install', 'catalog', 'url'] }),
  e('labs.workflows', 'Workflows', 'labs', { key: 'workflowsEnabled', kw: ['durable', 'typescript', 'automation', 'journal', 'steps', 'agents', 'labs', 'runs', 'replay', 'hot reload', 'sleep'] }),
  e('apps.unsigned', 'Allow unsigned plugins', 'labs', { tier: 'dev', key: 'allowUnsignedPlugins', kw: ['signature', 'signed', 'third-party', 'install'] }),
  e('labs.mcp-gateway', 'MCP gateway', 'labs', { scope: 'mac', kw: ['mcp', 'gateway', 'oauth', 'token', 'loopback', 'labs', 'agents'] }),
  e('labs.agent-mcp', 'Let agents suggest MCP servers', 'labs', { scope: 'mac', kw: ['mcp', 'agent', 'add server', 'approve', 'labs', 'coding'], was: ['Let agents propose MCP servers'] }),
  e('labs.screenagent', 'Screen agent', 'labs', { kw: ['screenagent', 'screen agent', 'computer use', 'screen', 'bot computer', 'click', 'labs', 'agent'] }),
  // Tools (MCP servers for coding sessions)
  e('tools.share', 'Share with coding sessions', 'connections', { scope: 'mac', kw: ['mcp', 'coding', 'claude', 'codex', 'servers', 'tools', 'share'], was: ['Share MCP servers with coding sessions'] }),
  e('tools.servers', 'Coding session servers', 'connections', { scope: 'mac', kw: ['mcp', 'add server', 'approve', 'secret', 'variable', 'env', 'oauth', 'sign in'], was: ['MCP servers for coding sessions'] }),
  e('tools.found', 'Found in your agents', 'connections', { scope: 'mac', kw: ['import', 'claude', 'codex', 'cursor', 'kiro', 'antigravity', 'config'] }),
  e('tools.signins', 'Needs sign-in', 'connections', { scope: 'mac', cond: true, kw: ['sign in', 'oauth', 'login', 'finish sign-in', 'redirect'], was: ['Needs attention'] }),
  e('tools.thread', 'One session\'s tools', 'connections', { scope: 'mac', kw: ['per thread', 'skills', 'switch', 'session'], was: ['One session'] }),
  e('apps.used-by', 'Apps this Bot can use', 'bot/permissions', { g: 'detail', scope: 'bot', cond: true, kw: ['which bots'], was: ['Used by'] }),
  e('apps.tools', 'What it can do', 'connections', { g: 'detail', scope: 'bot', cond: true, kw: ['tool policy', 'allow', 'ask', 'block'] }),
  e('apps.plugin-admin', 'Availability', 'advanced/engines', { tier: 'dev', g: 'detail', cond: true, kw: ['remove', 'update', 'whole app'] }),
  e('apps.memory-io', 'Export and import memories', 'data', { g: 'detail', cond: true, kw: ['jsonl', 'backup'] }),
  e('apps.view.backup', 'Backups', 'data', { g: 'detail', cond: true, kw: ['snapshots', 'encryption', 'restore'] }),
  e('apps.view.claude-code', 'Claude Code', 'connections', { g: 'detail', cond: true, kw: ['repos', 'sessions', 'limits'] }),
  e('apps.view.codex-cli', 'Codex', 'connections', { g: 'detail', cond: true, kw: ['codex', 'openai', 'cli', 'sign in', 'version', 'coding'] }),
  e('apps.view.google', 'Google accounts', 'connections', { g: 'detail', cond: true, kw: ['gmail', 'calendar', 'oauth'], was: ['Google Workspace'] }),
  e('apps.view.imessage', 'Messages', 'connections', { g: 'detail', cond: true, kw: ['imessage', 'recipients'] }),
  e('apps.view.meetings', 'Meetings', 'connections', { g: 'detail', cond: true, kw: ['briefings', 'before meetings', 'meeting cards', 'notes', 'overlay', 'microphone', 'shortcuts'], was: ['Briefings'] }),
  e('apps.view.vault', 'Secrets', 'safety', { g: 'detail', cond: true, kw: ['vault', 'passwords', '1password', 'import logins', 'csv', 'bitwarden', 'lastpass'] }),

  // Devices
  e('devices.paired', 'Paired devices', 'backends', { kw: ['pair a phone', 'tailscale', 'qr', 'code', 'phone', 'revoke'], was: ['Pair a phone', 'Add a phone'] }),
  e('devices.load-balancing', 'Computers for coding', 'backends', { kw: ['load balancing', 'load profile', 'priority', 'order', 'limit', 'hours', 'overnight', 'machines', 'cpu', 'memory', 'prefer', 'less often', 'manual only', 'weights', 'auto', 'computers'], was: ['Load balancing'] }),
  e('devices.ssh', 'SSH environments', 'backends', { scope: 'mac', kw: ['ssh', 'remote', 'host', 'tunnel', 'known_hosts', 'ssh config', 'wsl', 'update server', 'forward port', 'password'] }),
  e('devices.sources', 'Device sources', 'backends', { scope: 'mac', kw: ['simulator', 'ssh', 'cloud', 'pool', 'remote device', 'expo', 'check versions', 'test connection', 'session cap'] }),
  e('devices.serve', 'Let other computers use this server', 'backends', { scope: 'mac', cond: true, kw: ['tailscale', 'open', 'share', 'network', 'turn on', 'other computers'] }),
  e('devices.auto-pair', 'Pair my computers automatically', 'backends', { scope: 'mac', cond: true, kw: ['auto pair', 'tailscale', 'without a code', 'by themselves'], was: ['Pair my Tailscale computers without a code'] }),
  e('devices.pair-home', 'Pair another computer', 'backends', { scope: 'mac', kw: ['remote server', 'home', 'code', 'address', 'link'], was: ['Pair this computer with a home device', 'Connect to another Tabs'] }),
  e('devices.phone-access', 'Phone access', 'advanced/server', { scope: 'mac', tier: 'dev', cond: true, kw: ['tailscale', 'bind'] }),
  e('devices.server', 'Server settings', 'backends', { kw: ['name', 'computer name', 'hostname', 'run work on'], was: ['This server'] }),
  e('devices.capture', 'Browser & Mac capture', 'advanced/server', { tier: 'dev', kw: ['token', 'extension'] }),

  // Shortcuts (the page was Voice & shortcuts until voice was archived)
  e('shortcuts.recent-switcher', 'Ctrl+Tab switches by recent use', 'shortcuts', { g: 'shortcuts', key: 'recentSwitcher', kw: ['recent tabs', 'most recently used', 'mru', 'switcher', 'ctrl tab', 'hold', 'list', 'strip order'] }),
  e('shortcuts.keybindings', 'Customize keybindings', 'shortcuts', { g: 'shortcuts', key: 'keybindings', was: ['Hide the sidebar', 'All shortcuts'], kw: ['rebind', 'remap', 'chord', 'key binding', 'conflict', 'reset', 'f6', 'shift f10', 'when'] }),
  e('shortcuts.quick', 'Quick entry shortcut', 'shortcuts', { g: 'shortcuts', scope: 'mac', key: 'quickShortcut', kw: ['quick chat', 'global', 'hotkey', 'alt space', 'floating'], was: ['Open voice shortcut'] }),
  e('shortcuts.snapshot', 'SnapShots', 'snapshots', { mac: true, scope: 'mac', kw: ['screenshot', 'capture window', 'screen grab', 'snap', 'draft', 'attach'] }),
  e('shortcuts.snapshot-key', 'SnapShots shortcut', 'snapshots', { mac: true, scope: 'mac', cond: true, kw: ['capture shortcut', 'hotkey', 'global'] }),
  e('shortcuts.snapshot-text', 'Include app text', 'snapshots', { mac: true, scope: 'mac', cond: true, kw: ['accessibility', 'window text', 'snapshot'] }),
  e('shortcuts.snapshot-sound', 'SnapShot sound', 'snapshots', { mac: true, scope: 'mac', cond: true, kw: ['shutter', 'pop', 'audio', 'snapshot'] }),
  e('shortcuts.snapshot-flash', 'Screen flash', 'snapshots', { mac: true, scope: 'mac', cond: true, kw: ['flash', 'snapshot'] }),
  e('shortcuts.snapshot-animation', 'Fly into the composer', 'snapshots', { mac: true, scope: 'mac', cond: true, kw: ['animation', 'snapshot', 'reduced motion'] }),
  e('shortcuts.snapshot-perms', 'SnapShot permissions', 'snapshots', { mac: true, scope: 'mac', cond: true, kw: ['screen recording', 'accessibility', 'privacy', 'helper'] }),

  // Routines
  e('routines.recovery', 'Interrupted work', 'bot/routines', { cond: true, kw: ['resume', 'crash'] }),
  e('routines.add', 'Add a routine', 'bot/routines', { kw: ['schedule', 'cron', 'repeat'] }),
  e('routines.list', 'Routines', 'bot/routines', { scope: 'bot', kw: ['scheduled', 'tasks'], was: ['Tasks'] }),
  e('insight.jobs', 'Saved jobs', 'bot/routines', { kw: ['jobs', 'saved prompts', 'run', 'rerun'] }),
  e('routines.proactive', 'Check my mail and calendar', 'general', { kw: ['check every', 'hours', 'interval', 'inbox', 'mail', 'calendar', 'proactive'], was: ['Check-ins', 'Check every', 'Proactive check-ins'] }),
  e('routines.run-now', 'Run a check now', 'general', { tier: 'dev', kw: ['sweep'] }),

  // Models (the Models page; per-Bot models live on Bots)
  e('models.default', 'Main model', 'models', { key: 'model', kw: ['llm', 'claude', 'gpt', 'default model'], was: ['Default model'] }),
  e('models.reviewer', 'Background model', 'models', { key: 'reviewerModel', kw: ['cheap model', 'quick checks', 'titles', 'auto approval', 'safety check', 'risky actions', 'reviewer'], was: ['Safety check model', 'Reviewer', 'Reviewer model', 'Activity line model', 'Quick checks', 'Quick check model'] }),
  e('models.effort', 'Thinking effort', 'models', { key: 'effort', kw: ['thinking', 'reasoning', 'effort'], was: ['Effort'] }),
  e('models.per-bot', 'Model', 'bot/model', { scope: 'bot', kw: ['bot models', 'override', 'model per bot'], was: ['Per Bot'] }),
  e('models.chatgpt-plan', 'ChatGPT plan', 'models', { kw: ['subscription', 'sign in', 'openai'] }),
  e('models.coding-models', 'Extra coding models', 'coding', { tier: 'more', kw: ['favorite', 'hide', 'custom model', 'model id', 'coding', 'picker', 'claude code', 'codex'], was: ['Coding model picker'] }),
  e('models.coding-limits', 'At a usage limit', 'coding/sessions', { key: 'codeLimitRecovery', kw: ['snooze', 'resume', 'limit', 'reset', 'usage', 'coding'], was: ['When a coding session hits its usage limit'] }),
  e('models.coding-handoff', 'History kept on handoff', 'coding/sessions', { tier: 'more', key: 'codeHandoffTokens', kw: ['handoff', 'fork', 'continue on', 'history', 'tokens', 'coding'], was: ['History a handoff carries'] }),
  e('models.coding-fallback', 'Fallback model', 'coding/sessions', { key: 'codeFallbackModel', kw: ['override', 'fallback', 'out of usage', 'plan', 'coding', 'model'], was: ['Fallback coding model'] }),
  e('models.coding-autocompact', 'Compact new sessions at', 'coding/sessions', { tier: 'more', key: 'codeAutoCompact', kw: ['compact', 'tokens', 'context', 'coding'], was: ['Auto-compact after'] }),
  e('models.coding-suggest', 'Suggest the next prompt', 'coding/sessions', { key: 'codeSuggestPrompt', kw: ['suggestion', 'predict', 'tab', 'ghost text', 'coding', 'codex', 'claude code'] }),
  e('models.coding-compaction', 'Compact long idle sessions', 'coding/sessions', { tier: 'more', key: 'codeIdleCompaction', kw: ['compact', 'auto-compact', 'context', 'idle', 'cache', 'coding'] }),
  e('models.terminal-font-size', 'Terminal text size', 'appearance', { key: 'terminalFontSize', kw: ['terminal', 'font', 'size', 'text', 'shell', 'coding'] }),
  e('models.terminal-confirm-close', 'Confirm closing a terminal', 'coding/view', { key: 'terminalConfirmClose', kw: ['terminal', 'close', 'confirm', 'running process', 'shell', 'coding'] }),
  e('models.terminal-screen-reader', 'Terminal screen-reader mode', 'coding/view', { key: 'terminalScreenReader', kw: ['terminal', 'accessibility', 'screen reader', 'voiceover', 'shell', 'coding'] }),
  e('models.coding-effort-display', 'Effort in the model chip', 'coding/sessions', { key: 'codeEffortDisplay', kw: ['effort', 'bars', 'label', 'chip', 'coding'] }),
  e('models.cli-updates', 'Coding CLIs', 'coding', { scope: 'mac', kw: ['update', 'install', 'claude code', 'codex', 'cursor', 'grok', 'cli', 'version', 'outdated', 'homebrew', 'npm', 'set up'] }),
  e('models.cli-update-checks', 'Check for CLI updates', 'coding', { scope: 'mac', key: 'providerUpdateChecks', kw: ['update', 'cli', 'network', 'version', 'check'], was: ['Check for updates', 'Check for CLI updates'] }),
  e('models.cli-auto-update', 'Update CLIs automatically', 'coding', { scope: 'mac', key: 'autoUpdateProviders', kw: ['update', 'cli', 'automatic', 'auto-update', 'idle'], was: ['Update automatically', 'Update coding CLIs automatically'] }),
  e('models.coding-engine', 'Default engine', 'coding', { kw: ['codex', 'cursor', 'grok', 'claude code', 'coding', 'default engine', 'sessions'], was: ['Coding engine'] }),
  e('models.codex', 'Codex', 'coding', { kw: ['codex', 'openai', 'cli', 'sign in', 'login', 'version', 'coding', 'chatgpt'] }),
  e('models.acp-agents', 'Other agents', 'coding', { tier: 'more', kw: ['acp', 'opencode', 'gemini', 'kiro', 'agent client protocol', 'other agent', 'coding', 'cli', 'custom command', 'preset', 'unverified'] }),
  e('models.grok', 'Grok', 'coding', { kw: ['grok', 'grok cli', 'xai', 'cli', 'sign in', 'login', 'version', 'coding', 'models'] }),
  e('models.cursor', 'Cursor', 'coding', { kw: ['cursor', 'cursor-agent', 'cli', 'sign in', 'login', 'version', 'coding', 'models'] }),
  e('models.cursor-sdk', 'Cursor SDK', 'coding', { tier: 'more', kw: ['cursor', 'sdk', 'grok build', 'sign in', 'login', 'coding', 'images', 'steer', 'rewind', 'sub-agents', 'sandbox', 'unverified'] }),
  e('models.per-bot-coding-engine', 'Coding engine', 'bot/model', { scope: 'bot', kw: ['codex', 'cursor', 'grok', 'claude code', 'coding engine'] }),
  e('models.per-bot-coding-model', 'Coding model', 'bot/model', { scope: 'bot', kw: ['coding model', 'coding engine', 'cursor models', 'codex', 'grok', 'engine default'] }),
  e('models.engine-accounts', 'Coding accounts', 'coding', { kw: ['work', 'personal', 'login', 'account', 'claude code', 'codex', 'profile', 'sign in'], was: ['Engine accounts'] }),
  // Environment and launch (plugins/claude-code ProfilesCard): a section for each engine without accounts
  ...(['cursor-cli', 'grok'] as const).map((id) => e(`models.launch.${id}`, `${id === 'grok' ? 'Grok' : 'Cursor'} environment`, 'coding', { kw: ['environment', 'variables', 'arguments', 'binary', 'launch', id, 'coding'] })),
  e('models.accounts.claude-code', 'Claude Code accounts', 'coding', { kw: ['work', 'personal', 'login', 'account', 'claude-code', 'profile'] }),
  e('models.accounts.codex', 'Codex accounts', 'coding', { kw: ['work', 'personal', 'login', 'account', 'codex', 'profile'] }),
  e('models.claude-plan', 'Claude plan', 'models', { cond: true, kw: ['claude code', 'subscription', 'cli', 'refresh models', 'new models'], was: ['Claude plan (CLI)'] }),
  e('models.model-details', 'Model details', 'advanced/engines', { tier: 'dev', key: 'modelOverrides', kw: ['context window', 'vision', 'reasoning', 'override'] }),
  e('models.providers', 'Connect', 'models', { kw: ['anthropic', 'openai', 'providers', 'sign in'], was: ['Providers'] }),
  e('models.local-backend', 'Server for local models', 'models', { kw: ['llama', 'ollama', 'openai compatible', 'local backend'], was: ['Local backend', 'Models on this Mac'] }),

  // Usage (the Usage page: what was spent, never a limit on it)
  e('usage.details', 'Usage', 'usage', { cond: true, kw: ['usage details', 'usage', 'range', 'today', 'daily spend', 'spend by bot', 'where it goes', 'spend by model', 'paid with', 'chart', 'cost', 'tokens', 'breakdown'], was: ['Range', 'Today', 'Daily spend', 'Spend by Bot', 'Where it goes', 'Spend by model', 'Paid with'] }),
  e('usage.model-prices', 'Model prices', 'usage', { cond: true, key: 'usageConfig.priceOverrides', kw: ['price', 'cost', 'per million', 'set price', 'unpriced', 'override', 'alias', 'map', 'merge', 'rename model', 'counts as'], was: ['Model aliases', 'Model prices and names'] }),
  e('usage.model-filter', 'Model filter', 'usage', { cond: true, key: 'usageConfig.filter', kw: ['include', 'exclude', 'hide model', 'filter'] }),
  e('usage.retention', 'Usage history kept', 'usage', { cond: true, key: 'usageConfig.retentionDays', kw: ['retention', 'days', 'history', 'forever', 'unlimited'] }),
  e('usage.sources', 'Limits from another service', 'usage', { key: 'usageSources.enabled', kw: ['quota', 'http', 'hub', 'cliproxyapi', 'cliproxy', 'limits', 'accounts', 'bearer', 'source'], was: ['Outside quota sources'] }),
  e('usage.reset-credits', 'Show saved plan resets', 'usage', { key: 'usageSources.resetCredits', kw: ['reset', 'credit', 'use reset', 'claude', 'codex', 'banked', 'redeem', 'limits'], was: ['Reset credits'] }),

  // Secret providers (Safety > Secret providers)
  e('safety.secret-providers', '1Password accounts', 'safety', { kw: ['secret', 'secrets', 'provider', '1password', 'op', 'onepassword', 'service account', 'connect', 'vault', 'reference', 'op://', 'unverified'] }),

  // Health (System)
  e('health.checklist', 'Setup', 'advanced', { cond: true, scope: 'mac', kw: ['bot computer checklist', 'docker', 'runtime', 'image', 'phone access'], was: ['System'] }),
  e('health.remote-only', 'Use only the paired server', 'backends', { scope: 'mac', kw: ['thin client', 'no local server', 'remote only', 'never start', 'this computer'] }),
  e('health.server', 'Servers', 'backends', { tier: 'everyday', scope: 'mac', kw: ['server', 'remote', 'url', 'local', 'switch', 'pair', 'home', 'linux', 'backend'], was: ['Server', 'Backends', 'Serving'] }),
  e('health.environments', 'Environments', 'backends', { scope: 'mac', kw: ['machines', 'check connection', 'diagnostics', 'address', 'route', 'mcp url', 'pin', 'map', 'latency'] }),
  e('health.kill-switch', 'Stop all Bots', 'safety', { kw: ['halt', 'resume', 'kill switch'], was: ['Stop all', 'Stop everything'] }),
  e('health.local-exec', 'Commands on this computer', 'safety', { scope: 'mac', kw: ['commands', 'run on this mac', 'mac'], was: ['Local execution', 'Commands on this Mac'] }),
  e('health.gate-scripts', 'Gate scripts on routines', 'general', { key: 'routineGateScripts', kw: ['gate', 'precheck', 'shell', 'scheduled task'] }),
  e('health.agent-schedules', 'Let coding agents schedule tasks', 'coding/sessions', { key: 'agentSchedules', kw: ['schedule_task', 'scheduled task', 'agent'] }),
  e('health.hold-webhooks', 'Replay held webhooks', 'general', { key: 'holdWebhooks', kw: ['webhook', 'relay', 'offline', 'hold'] }),
  e('health.webhooks', 'Let other apps start routines', 'general', { key: 'allowWebhooks', kw: ['webhook', 'web link'], was: ['Incoming webhooks'] }),

  // Memory
  e('memory.search', 'Search memories', 'bot/memory', { scope: 'mac', cond: true }),
  e('memory.import', 'Import from another assistant', 'bot/memory', { scope: 'bot', cond: true, kw: ['import memories', 'paste', 'chatgpt', 'migrate'] }),
  e('memory.this-bot', 'This Bot memories', 'bot/memory', { scope: 'bot', cond: true, kw: ['remember', 'edit', 'delete'] }),
  e('memory.shared', 'Shared with every Bot', 'bot/memory', { cond: true, kw: ['about you', 'owner'] }),
  e('memory.corrections', 'Corrections', 'bot/memory', { scope: 'bot', cond: true, kw: ['learned', 'feedback'] }),
  e('memory.summaries', 'Summaries', 'advanced/tuning', { tier: 'dev', cond: true, was: ['Search model'] }),

  // Activity
  e('activity.feed', 'Activity', 'safety', { tier: 'dev', kw: ['bot to bot', 'bot messages', 'audit', 'undo', 'log'], was: ['Bot messages'] }),

  // Computer
  e('computer.runtime', 'Bot computers run in', 'advanced', { tier: 'everyday', cond: true, mac: true, kw: ['docker', 'apple container', 'sandbox'] }),
  e('computer.boxes', 'Bot computers', 'bot/computer', { tier: 'everyday', scope: 'bot', cond: true, kw: ['memory limit', 'dock', 'snapshot', 'reset', 'update'] }),
  e('computer.unused-storage', 'Unused storage', 'data', { tier: 'everyday', cond: true, kw: ['clean up', 'volumes'] }),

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
  e('limits.persistence', 'Persistence', 'advanced/tuning', { key: 'loop.persistence', kw: ['retry'] }),
  e('limits.concierge', 'Pass requests to other Bots', 'advanced/tuning', { key: 'crew.concierge', kw: ['crew', 'router'], was: ['Concierge routing'] }),

  // Loop log
  e('loop.log', 'Bot activity log', 'advanced/server', { kw: ['agent loop', 'debug'], was: ['Loop log'] }),

  // Raw health
  e('rawhealth.summary', 'Health, last 24 hours', 'advanced/server', { kw: ['crashes', 'failed wakes', 'stuck jobs'], was: ['Raw health'] }),
  e('rawhealth.errors', 'Recent errors', 'advanced/server', { kw: ['crashes', 'trace', 'latest', 'most common', 'copy'], was: ['Errors by surface', 'Failure summary'] }),
  e('rawhealth.digest', 'Tell me when things keep failing', 'advanced/server', { key: 'healthDigest.enabled', kw: ['daily digest', 'failure alerts'] }),
  e('diagnostics.logs', 'Open logs folder', 'advanced/server', { kw: ['server.log', 'finder', 'reveal'] }),
  e('diagnostics.resources', 'Resource monitor', 'advanced/server', { kw: ['footprint', 'cpu', 'memory', 'disk', 'io', 'monitor', 'retry', 'resident'] }),
  e('diagnostics.host', 'Host state', 'advanced/server', { kw: ['battery', 'power', 'low power', 'thermal', 'idle', 'locked', 'speed limit'] }),
  e('diagnostics.timeline', 'Timeline', 'advanced/server', { kw: ['cpu', 'memory', 'disk', 'chart', 'history', 'window'], was: ['Process history'] }),
  e('diagnostics.tree', 'Processes', 'advanced/server', { kw: ['server', 'agents', 'terminal', 'renderer', 'electron', 'category', 'stop', 'sigint', 'sigkill', 'pid', 'kill', 'cpu', 'memory'], was: ['Process tree', 'Child processes'] }),
  e('diagnostics.operations', 'File I/O by operation', 'advanced/server', { kw: ['read', 'write', 'blob', 'audit', 'backup', 'logical'] }),
  e('diagnostics.otlp', 'OpenTelemetry export', 'advanced/server', { kw: ['otlp', 'otel', 'traces', 'metrics', 'logs', 'collector', 'telemetry'] }),
  e('diagnostics.otlp-traces', 'Traces endpoint', 'advanced/server', { key: 'telemetry.tracesUrl', kw: ['otlp', 'spans', 'collector', 'url'] }),
  e('diagnostics.otlp-metrics', 'Metrics endpoint', 'advanced/server', { key: 'telemetry.metricsUrl', kw: ['otlp', 'gauges', 'collector', 'url'] }),
  e('diagnostics.otlp-logs', 'Logs endpoint', 'advanced/server', { key: 'telemetry.logsUrl', kw: ['otlp', 'errors', 'collector', 'url'] }),
  e('rawhealth.digest-threshold', 'Failures needed', 'advanced/server', { key: 'healthDigest.threshold' }),

  // Coding: worktrees (the Claude Code app page; stored in the plugin's config, not a server settings key)
  e('coding.permission-default', 'Permissions for new sessions', 'coding/sessions', { g: 'detail', cond: true, kw: ['dangerously allow all', 'allow all', 'full access', 'supervised', 'auto-accept', 'skip permissions', 'bypass', 'approvals', 'yolo', 'coding', 'claude code', 'codex'], was: ['Permissions for new coding sessions'] }),
  e('coding.branch-prefix', 'Branch prefix', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['worktree', 'branch name', 'session branches', 'git', 'coding'] }),
  e('coding.worktree-location', 'Worktree location', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['worktree', 'folder', 'directory', 'per repo', 'git', 'coding'] }),
  e('coding.worktree-cleanup', 'Clean up finished worktrees', 'coding/git', { g: 'detail', cond: true, kw: ['worktree', 'remove', 'merged', 'delete', 'git', 'coding'] }),
  e('coding.worktree-delete', 'Delete worktree with its session', 'coding/git', { g: 'detail', cond: true, kw: ['worktree', 'delete', 'session', 'thread', 'remove', 'branch', 'git', 'coding'] }),
  e('coding.cleanup', 'Clean up idle worktrees', 'coding/git', { g: 'detail', cond: true, kw: ['cleanup', 'storage', 'inactive', 'days', 'worktree', 'remove', 'merged', 'settled', 'git', 'coding'], was: ['Automatic cleanup rules', 'Automatic worktree cleanup'] }),
  e('coding.cleanup-repo', 'Cleanup per project', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['project', 'repo', 'override', 'inherit', 'sparse', 'checkout', 'worktree', 'cleanup', 'coding'], was: ['Per-project cleanup and sparse checkout'] }),
  e('coding.retention', 'Keep Bot captures and logs for', 'data', { was: ['Keep captures and logs for'], g: 'detail', cond: true, kw: ['retention', 'captures', 'logs', 'storage', 'days', 'rotated', 'cleanup', 'coding'] }),
  e('coding.cleanup-now', 'Clean up now', 'coding/git', { g: 'detail', cond: true, kw: ['delete now', 'cleanup', 'report', 'removed', 'kept', 'orphaned', 'worktree', 'coding'] }),
  e('coding.clone-host-folders', 'Clone into host folders', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['clone', 'ghq', 'host', 'owner', 'folder layout', 'projects', 'git', 'coding'] }),
  e('coding.auto-pull', 'Keep checkouts up to date', 'coding/git', { g: 'detail', cond: true, kw: ['pull', 'fast-forward', 'fetch', 'behind', 'sync', 'git', 'coding'] }),
  e('coding.fetch-interval', 'Fetch from origin', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['fetch', 'interval', 'minutes', 'behind', 'refresh', 'git', 'coding'] }),
  e('coding.commit-style', 'Commit and PR wording', 'coding/git', { g: 'detail', cond: true, kw: ['commit', 'message', 'pull request', 'conventional', 'template', 'writer', 'git', 'coding'] }),
  e('coding.writer-model', 'Commit and PR writer model', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['commit', 'pull request', 'model', 'writer', 'text generation', 'git', 'coding'] }),
  e('coding.branch-naming', 'Branch naming', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['branch', 'semantic', 'feat', 'fix', 'prefix', 'instructions', 'worktree', 'git', 'coding'] }),
  e('pulls.merge-method', 'Pull request merge method', 'coding/git', { g: 'detail', cond: true, kw: ['merge', 'squash', 'rebase', 'pull request', 'default', 'per repository', 'github'] }),
  e('pulls.routing', 'Read pull requests remotely', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['pull request', 'gh', 'paired computer', 'route', 'read and act', 'github', 'machine'], was: ['Read pull requests on another computer'] }),
  e('issues.accounts', 'Linear and Jira accounts', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['issues', 'linear', 'jira', 'api key', 'token', 'atlassian', 'site', 'account', 'tracker', 'unverified'] }),
  e('issues.places', 'Where issues are read from', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['issues', 'repository', 'team', 'project', 'github', 'gitlab', 'forgejo', 'azure devops', 'linear team', 'jira project', 'bind', 'tracker'] }),
  e('coding.submodules', 'Submodules in new worktrees', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['worktree', 'submodule', 'recursive', 'skip', 'git', 'coding'] }),
  e('coding.fast-worktree', 'Faster new worktrees', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['worktree', 'checkout', 'apfs', 'copy-on-write', 'clone', 'cache', 'speed', 'labs', 'macos', 'coding'], was: ['Fast worktree checkout (Labs)'] }),
  e('coding.pr-templates', 'Follow pull request templates', 'coding/git', { g: 'detail', cond: true, kw: ['pull request', 'template', 'description', 'writer', 'git', 'coding'] }),
  e('coding.agent-credits', 'Remove agent credits when merging', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['co-authored-by', 'generated with', 'trailer', 'squash', 'merge message', 'claude', 'codex', 'coding'] }),
  e('coding.review-guide', 'Review guide model and instructions', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['review', 'guide', 'model', 'instructions', 'pull request', 'diff', 'coding'] }),
  e('coding.scope', 'Project overrides', 'coding/sessions', { g: 'detail', cond: true, kw: ['provider', 'engine', 'mcp', 'tools', 'skills', 'paragraph', 'per project', 'project', 'scope', 'inherit', 'override', 'all projects', 'environment', 'coding'], was: ['Response streaming', 'Engines for this project', 'MCP servers for this project', 'Skills for this project', 'Applying settings for'] }),
  e('coding.default-model', 'Default model', 'coding/sessions', { g: 'detail', cond: true, kw: ['project', 'model', 'new sessions', 'override', 'coding'] }),
  e('coding.default-workspace', 'Workspace', 'coding/sessions', { g: 'detail', cond: true, kw: ['project', 'worktree', 'current checkout', 'local', 'override', 'coding'], was: ['Workspace for new sessions'] }),
  e('coding.notify', 'Coding session alerts', 'notifications', { g: 'detail', cond: true, kw: ['notification', 'alert', 'banner', 'push', 'phone', 'needs me', 'finished', 'failed', 'merged', 'coding'], was: ['Notify me about coding sessions'] }),
  e('coding.notify-how', 'Alert style', 'notifications', { g: 'detail', cond: true, kw: ['toast', 'in-app', 'sound only', 'banner', 'notification sound', 'alert', 'coding'], was: ['Toast instead of a banner while Tabs is in front', 'How to tell me about coding sessions'] }),
  e('coding.row-layout', 'Session row layout', 'coding/sessions', { tier: 'more', g: 'detail', cond: true, kw: ['sidebar', 'row', 'layout', 'branch', 'pull request', 'provider', 'project', 'coding'], was: ['Session rows'] }),
  e('coding.session-sort', 'Sort sessions by', 'coding/sessions', { g: 'detail', cond: true, kw: ['order', 'created', 'last activity', 'newest', 'sessions list', 'coding'] }),
  e('coding.auto-settle-days', 'Settle idle sessions after', 'coding/sessions', { g: 'detail', cond: true, kw: ['auto settle', 'inactive', 'days', 'idle', 'sessions list', 'coding'] }),
  e('coding.auto-settle-merge', 'Settle after pull request closes', 'coding/sessions', { g: 'detail', cond: true, kw: ['auto settle', 'merged', 'closed', 'pull request', 'pr', 'coding'], was: ['Settle when its pull request merges or closes'] }),
  e('coding.auto-settle-keep-prs', 'Keep sessions with pull requests', 'coding/sessions', { tier: 'more', g: 'detail', cond: true, kw: ['auto settle', 'pull request', 'keep', 'coding'], was: ['Keep sessions that have a pull request'] }),
  e('coding.snooze-presets', 'Snooze presets', 'coding/sessions', { g: 'detail', cond: true, kw: ['snooze', 'hide until', 'wake', 'sessions list', 'later', 'coding'] }),
  e('archive.sessions', 'Archived sessions', 'archive', { g: 'detail', kw: ['archive', 'unarchive', 'hidden sessions', 'delete', 'coding'] }),
  e('coding.sessions-layout', 'Group sessions', 'coding/sessions', { g: 'detail', cond: true, kw: ['sidebar', 'project', 'folders', 'date', 'boring sidebar', 'sessions', 'coding'] }),
  e('coding.project-order', 'Project order', 'coding/sessions', { tier: 'more', g: 'detail', cond: true, kw: ['folders', 'sort', 'manual', 'created', 'last activity', 'projects', 'sessions', 'coding'] }),
  e('coding.project-grouping', 'Group checkouts', 'coding/sessions', { tier: 'more', g: 'detail', cond: true, kw: ['repository', 'checkout', 'path', 'worktree', 'machine', 'project', 'coding'] }),
  e('coding.thread-groups', 'Session groups', 'coding/sessions', { tier: 'more', g: 'detail', cond: true, kw: ['group', 'colour', 'color', 'labs', 'beta', 'sessions', 'coding'], was: ['Thread groups (beta)'] }),
  e('sourcecontrol.tokens', 'Host tokens', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['source control', 'token', 'bitbucket', 'gitcafe', 'tanstack', 'cursor origin', 'github', 'gitlab', '1password', 'secret', 'pull request'] }),
  e('coding.hide-tagged-threads', 'Hide tagged sessions', 'coding/sessions', { tier: 'more', g: 'detail', cond: true, kw: ['tags', 'hide', 'threads', 'sessions list', 'subagents', 'side chats', 'coding'], was: ['Hide tagged threads'] }),
  e('coding.hidden-thread-tags', 'Tags to hide', 'coding/sessions', { tier: 'more', g: 'detail', cond: true, kw: ['tags', 'hide', 'threads', 'sessions list', 'coding'] }),
  e('coding.report-to', 'When your session finishes', 'notifications', { g: 'detail', cond: true, kw: ['report', 'tell the bot', 'finished', 'chat', 'notice', 'coding'], was: ['When a coding session you started finishes'] }),
  e('coding.proactive-panels', 'Open panels automatically', 'coding/sessions', { g: 'detail', cond: true, kw: ['diff', 'pull request', 'subagent', 'auto open', 'background', 'panel', 'changes', 'coding'], was: ['Open panels proactively'] }),
  e('coding.diff-layout', 'Diff layout', 'coding/view', { g: 'detail', cond: true, kw: ['diff','split','side by side','stacked', 'coding', 'review'] }),
  e('coding.file-wrap', 'Wrap lines in files', 'coding/view', { g: 'detail', cond: true, kw: ['files','wrap','long lines','word wrap','viewer', 'coding'], was: ['Word wrap in the file viewer'] }),
  e('coding.diff-wrap', 'Wrap long lines in diffs', 'coding/view', { g: 'detail', cond: true, kw: ['diff','wrap','long lines', 'coding', 'review'] }),
  e('coding.diff-whitespace', 'Hide whitespace changes in diffs', 'coding/view', { g: 'detail', cond: true, kw: ['diff','whitespace','indent','-w', 'coding', 'review'] }),
  e('coding.diff-context', 'Lines around each change', 'coding/view', { g: 'detail', cond: true, kw: ['diff','context','unchanged lines', 'coding', 'review'] }),
  e('coding.diff-hide-tests', 'Hide test files in diffs', 'coding/view', { g: 'detail', cond: true, kw: ['diff','tests','spec', 'coding', 'review'] }),
  e('coding.diff-colorblind', 'Colour-blind colours in diffs', 'coding/view', { g: 'detail', cond: true, kw: ['diff','colour blind','color blind','accessibility','red green', 'coding', 'review'] }),
  e('coding.outside-agents', 'Outside agents', 'coding', { tier: 'more', g: 'detail', cond: true, kw: ['mcp', 'mcp url', 'token', 'connect', 'claude code', 'codex', 'cursor', 'terminal', 'another app', 'coding'], was: ['Outside agents (use Tabs from another app)'] }),
  e('coding.projects', 'Projects', 'coding/git', { g: 'detail', cond: true, kw: ['repositories', 'repo', 'folder', 'add project', 'checkout', 'base branch', 'hooks', 'actions', 'scripts', 'coding'] }),
  e('coding.permission-act', 'When a session wants to act', 'coding/sessions', { g: 'detail', cond: true, kw: ['permissions', 'approvals', 'ask', 'auto', 'allowed tools', 'coding'] }),
  e('coding.allowed-tools', 'Allowed tools', 'coding/sessions', { g: 'detail', cond: true, kw: ['permissions', 'approvals', 'allow list', 'git', 'edit', 'coding'] }),
  e('coding.deny-rules', 'Extra deny rules', 'coding/sessions', { g: 'detail', cond: true, kw: ['permissions', 'block', 'refuse', 'deny list', 'bash', 'secrets', 'coding'] }),
  e('coding.terminal-approvals', 'Terminal approvals', 'coding/sessions', { g: 'detail', cond: true, kw: ['permissions', 'agent decides', 'live terminal', 'ask me', 'coding'] }),
  e('coding.allow-bypass', 'Allow bypass-permissions coding sessions', 'coding/sessions', { g: 'detail', cond: true, kw: ['permissions', 'skip', 'without approval', 'yolo', 'bot', 'coding'] }),
  e('coding.session-terminal', 'Session terminal', 'coding/sessions', { g: 'detail', cond: true, kw: ['structured', 'live cli', 'headless', 'interactive', 'terminal', 'coding'] }),
  e('coding.default-bot', 'Default Bot for sessions', 'coding/sessions', { g: 'detail', cond: true, kw: ['bot', 'host', 'owner', 'main', 'coding'] }),
  e('coding.codex-tools', 'Codex tools', 'coding', { tier: 'more', g: 'detail', cond: true, kw: ['codex', 'global setup', 'plugins', 'mcp', 'coding'] }),
  e('coding.cli-path', 'Claude CLI path', 'coding', { tier: 'more', g: 'detail', cond: true, kw: ['claude', 'binary', 'executable', 'not found', 'path', 'coding'] }),
  e('coding.claude-setup', 'Claude Code setup', 'coding', { tier: 'more', g: 'detail', cond: true, kw: ['claude', 'mcp servers', 'plugins', 'marketplace', 'doctor', 'health', 'sign in', 'background sessions', 'coding'] }),
  e('pulls.repo-methods', 'Merge method by repository', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['squash', 'rebase', 'merge commit', 'pull request', 'github', 'coding'] }),
  e('coding.forges', 'Git hosts', 'coding/git', { tier: 'more', g: 'detail', cond: true, kw: ['source control', 'github', 'gitlab', 'bitbucket', 'azure', 'gh', 'glab', 'account', 'sign in', 'coding'] }),
  e('coding.linked-servers', 'Linked servers', 'backends', { tier: 'more', g: 'detail', cond: true, kw: ['peer', 'another computer', 'pairing code', 'remote session', 'laptop closed', 'coding'] }),
  e('coding.global-setup', 'Use my Claude Code setup', 'coding', { tier: 'more', g: 'detail', cond: true, kw: ['claude', 'mcp', 'hooks', 'plugins', 'claude.md', 'user settings', 'serena', 'coding'], was: ['Use my global Claude Code setup'] }),
]

/** Settings that were removed: not rows, but search still answers for them and says where the choice went. Stored values keep working. */
export interface RemovedSetting { label: string; was: string[]; where: string }
export const REMOVED_SETTINGS: readonly RemovedSetting[] = [
  { label: 'Spending limits', was: ['spending', 'daily limit', 'daily cap', 'limit', 'limits', 'budget', 'cost cap', 'spending caps', 'per provider caps', 'per feature caps', 'budget per session', 'hard stop', 'stop at the limit', 'all bots (usd)', 'per bot (usd)'], where: 'Removed: Bots never stop because of money. Usage shows what was spent' },
  { label: 'Agent loop and crew limits, coding session limits', was: ['max steps', 'rounds', 'subagent', 'parallel subagents', 'job stall', 'bot-started chats', 'bot-to-bot', 'per hour', 'idle sessions', 'silent session', 'minutes per turn', 'concurrent sessions'], where: 'Removed: these limits are fixed in code' },
  { label: 'Corner radius, message bubbles', was: ['corner radius', 'radius', 'round', 'sharp', 'message bubbles', 'bubbles'], where: 'Removed: one fixed look' },
  { label: 'Show Bot edits in documents', was: ['doc diffs', 'document diffs', 'bot edits', 'changes'], where: 'Removed: always on, every edit has Undo' },
  { label: 'Describe your style', was: ['style prompt', 'custom style', 'dashboard style prompt'], where: 'Removed: tell the Bot in chat' },
  { label: 'Animated avatar', was: ['avatar', 'presence', 'motion'], where: 'Removed: avatars are always animated' },
  { label: 'Show Bots in the menu bar (the notch pill) and its options', was: ['notch', 'pill', 'menu bar', 'crew', 'rowers', 'full screen', 'other displays', 'display', 'monitor'], where: 'Removed: the notch pill was cut; the menu bar icon still shows when Bots work or need you' },
  { label: 'Working section in the session list', was: ['working section', 'active sessions'], where: 'Removed: running sessions lead the one list; a row is ended from its menu or with Delete' },
  { label: 'Show what the Bot is doing', was: ['activity line', 'status line', 'live activity'], where: 'Removed: the status line is always on' },
  { label: 'Backup model', was: ['fallback model', 'failover', 'outage'], where: 'Removed: chosen from the models you have connected' },
  { label: 'Save long replies as files', was: ['autosave', 'long replies'], where: 'Removed: always on, delete files in the Library' },
  { label: 'Dictate anywhere, wake word, push-to-talk and instant commands', was: ['dictate anywhere', 'hey tabby', 'wake word', 'push-to-talk', 'instant commands', 'spoken replies', 'reply voice', 'speaking speed'], where: 'Removed: these voice features are still archived (git tag archive/voice-2026-11-26). Dictation in the message box is back, in Settings > Voice' },
  { label: 'Spoken replies model', was: ['voice model', 'spoken replies'], where: 'Removed: Automatic is always right' },
  { label: 'New tab and close tab shortcuts', was: ['new tab', 'close tab', 'command t', 'command w', 'thread shortcut'], where: 'Removed: there are no tabs' },
  { label: 'Instant commands list, where speech goes', was: ['commands list', 'where speech goes'], where: 'Now the help line under Instant commands' },
  { label: 'Sidebar links', was: ['sidebar links', 'footer', 'pull requests', 'issues', 'usage'], where: 'Removed: the sidebar foot is only New Bot, Library and Settings. Usage has its own Settings page; pull requests and issues are in coding tabs' },
  { label: 'Waiting on you', was: ['inbox', 'requests'], where: 'Removed: waiting Bots ask in their chat' },
  { label: 'Check-in options', was: ['check-in options', 'checkin schema'], where: 'Removed: each Bot has its own check-in settings' },
  { label: 'If my ChatGPT plan runs out', was: ['plan fallback', 'use my api key', 'never use my api key while signed in', 'chatgpt plan only'], where: 'Removed: Tabs takes no API keys, so a ChatGPT plan that runs out just stops' },
  { label: 'Memory conflicts', was: ['conflicts', 'contradiction', 'superseded'], where: 'Removed' },
  { label: 'Needs attention', was: ['errors', 'failed', 'problems', 'health'], where: 'Removed from General: errors are under Dev mode, Server and logs' },
  { label: 'Add another provider (custom OpenAI-compatible endpoint with an API key)', was: ['custom provider', 'openai compatible', 'openrouter', 'groq', 'together', 'base url', 'custom endpoint', 'lm studio', 'api key'], where: 'Removed: pasted API keys were cut; chat runs on the Claude plan, ChatGPT sign-in or a local model' },
  { label: 'OpenCode models for Bots', was: ['cursor accounts', 'use opencode models'], where: 'Removed: coding sessions run on Claude Code, Codex, Cursor or Grok' },
  { label: 'Bot picker on Memory', was: ['memory bot'], where: 'Memory is on each Bot' },
  { label: 'New Bot', was: ['new bot', 'create bot', 'add bot'], where: 'Removed from General: use New Bot in the sidebar' },
  { label: 'Show Bot names', was: ['bot names', 'sidebar names', 'labels'], where: 'Removed: the sidebar shows icons only' },
  { label: 'Check power state every', was: ['power check', 'poll', 'interval'], where: 'Removed: power is checked every minute' },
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

// ---- Defaults diff: the one place that knows which registry rows can be reset, and what resetting writes. ----

/** Keys that cannot be reset by writing the value alone: the level also sets a preset of switches (autonomyPatch), so its row has no reset. */
const NO_RESET = new Set(['autonomy', 'autonomyOverride'])
/** Pages whose rows "Restore defaults" leaves alone: approvals and permissions are never loosened or tightened in bulk. A row there still has its own reset. */
const KEEP_ON_RESTORE = new Set(['safety'])

const getPath = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o)
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  const ks = new Set([...Object.keys(x), ...Object.keys(y)])
  return [...ks].every((k) => same(x[k], y[k]))
}

/** Registry rows (with a settings key and a known default) whose current value differs from the default. `all: false` leaves out the pages Restore defaults keeps. */
export function defaultsDiff(settings: unknown, defaults: unknown, opts: { all?: boolean; entries?: readonly SettingsEntry[] } = {}): SettingsEntry[] {
  return (opts.entries ?? SETTINGS_REGISTRY).filter((x) => x.key && !NO_RESET.has(x.key) && (opts.all !== false || !KEEP_ON_RESTORE.has(x.section))
    && getPath(defaults, x.key) !== undefined && !same(getPath(settings, x.key), getPath(defaults, x.key)))
}

/** The settings patch that puts these rows back to their defaults: one value per top-level key, a nested key (`budget.ntfy`) rewritten inside a copy of its parent. */
export function resetPatch(entries: readonly SettingsEntry[], settings: unknown, defaults: unknown): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const x of entries) {
    const path = x.key!.split('.')
    if (path.length === 1) { patch[path[0]!] = getPath(defaults, x.key!); continue }
    const top = (patch[path[0]!] ??= structuredClone((settings as Record<string, unknown>)[path[0]!] ?? {})) as Record<string, unknown>
    let o = top
    for (const k of path.slice(1, -1)) o = (o[k] ??= {}) as Record<string, unknown>
    o[path[path.length - 1]!] = getPath(defaults, x.key!)
  }
  return patch
}
