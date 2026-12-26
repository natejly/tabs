/**
 * Where owner-facing copy sends people in Settings, in one place. Server and desktop strings import these instead of
 * spelling a page name, so a renamed page cannot leave a message pointing at nothing (desktop/src/test/settingsNames.test.ts
 * checks every page and section named here against the real UI).
 */

/** Page names as the Settings page list shows them (desktop lib/nav.ts SETTINGS_PAGES keys). */
export const SETTINGS_PAGE_LABELS = {
  general: 'General', appearance: 'Appearance', chat: 'Chat', browser: 'Browser', backends: 'Serving', models: 'Models', tools: 'Tools', safety: 'Safety', connections: 'Connections', integrations: 'Integrations', shortcuts: 'Keybindings', voice: 'Voice', snapshots: 'SnapShots', archive: 'Archive', advanced: 'Advanced', labs: 'Labs', about: 'About',
  'advanced/tuning': 'Agent tuning', 'advanced/engines': 'Engines & plugins', 'advanced/server': 'Server & logs',
} as const
export type SettingsPageId = keyof typeof SETTINGS_PAGE_LABELS

/** [page, section title on that page, whether it needs Dev mode]. A section is a title the page really renders. */
export const SETTINGS_WHERE = {
  general: ['general'],
  models: ['models'],
  connect: ['models', 'Connect'],
  claudePlan: ['models', 'Claude plan'],
  spending: ['models', 'Spending'],
  codingAgents: ['models', 'Coding agents'],
  safety: ['safety'],
  stopAll: ['safety', 'Stop everything'],
  activity: ['safety', 'Activity', 'dev'],
  connections: ['connections'],
  apps: ['connections', 'Apps'],
  google: ['connections', 'Google Workspace'],
  claudeCode: ['connections', 'Claude Code'],
  outsideAgents: ['connections', 'Outside agents'],
  meetings: ['connections', 'Meetings'],
  voice: ['voice'],
  skills: ['connections', 'Skills'],
  phoneAlerts: ['general', 'Phone alerts'],
  devices: ['connections', 'Paired devices'],
  browser: ['browser'],
  advanced: ['advanced'],
  webhooks: ['advanced', 'Let other apps start routines'],
  context: ['advanced/tuning', 'Context', 'dev'],
  agentLoop: ['advanced/tuning', 'Agent loop', 'dev'],
  approvalsByArea: ['advanced/tuning', 'Approvals by area', 'dev'],
  builtIn: ['advanced/engines', 'Built-in features', 'dev'],
  engines: ['advanced/engines', undefined, 'dev'],
  botComputerSetup: ['advanced/engines', 'Setup', 'dev'],
  recentErrors: ['advanced/server', 'Recent errors', 'dev'],
} as const satisfies Record<string, readonly [SettingsPageId, string?, 'dev'?]>

export type SettingsPlace = keyof typeof SETTINGS_WHERE

const where = (k: SettingsPlace): string => {
  const [page, section, dev] = SETTINGS_WHERE[k] as readonly [SettingsPageId, string?, 'dev'?]
  return `Settings > ${SETTINGS_PAGE_LABELS[page]}${section ? ` > ${section}` : ''}${dev ? ' (Dev mode)' : ''}`
}

/** "Settings > Models > Spending" and so on, ready to drop into a sentence. */
export const SETTINGS_PATHS = Object.fromEntries((Object.keys(SETTINGS_WHERE) as SettingsPlace[]).map((k) => [k, where(k)])) as Record<SettingsPlace, string>
