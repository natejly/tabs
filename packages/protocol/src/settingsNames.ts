/**
 * Where owner-facing copy sends people in Settings, in one place. Server and desktop strings import these instead of
 * spelling a page name, so a renamed page cannot leave a message pointing at nothing (desktop/src/test/settingsNames.test.ts
 * checks every page and section named here against the real UI).
 */

/** Page names as the Settings page list shows them (desktop lib/nav.ts SETTINGS_PAGES keys). */
export const SETTINGS_PAGE_LABELS = {
  general: 'General', notifications: 'Notifications', appearance: 'Appearance', chat: 'Chat', browser: 'Browser', shortcuts: 'Keybindings', voice: 'Voice', snapshots: 'SnapShots',
  models: 'Models', safety: 'Safety', usage: 'Usage',
  coding: 'Coding agents', 'coding/sessions': 'Sessions', 'coding/git': 'Projects & Git', 'coding/view': 'Diffs & terminal', archive: 'Archive',
  connections: 'Connections', backends: 'Serving',
  data: 'Backup & storage', advanced: 'Advanced', labs: 'Labs', about: 'About',
  'advanced/tuning': 'Agent tuning', 'advanced/engines': 'Engines & plugins', 'advanced/server': 'Server & logs',
} as const
export type SettingsPageId = keyof typeof SETTINGS_PAGE_LABELS

/** [page, section title on that page, whether it needs Dev mode]. A section is a title the page really renders. */
export const SETTINGS_WHERE = {
  general: ['general'],
  routines: ['general', 'Routines'],
  phoneAlerts: ['notifications', 'Phone alerts'],
  browser: ['browser'],
  botsBrowser: ['browser', "Bots' browser"],
  voice: ['voice'],
  models: ['models'],
  connect: ['models', 'Connect'],
  claudePlan: ['models', 'Claude plan'],
  localModels: ['models', 'Local models'],
  safety: ['safety'],
  stopAll: ['safety', 'Stop everything'],
  approvalsByArea: ['safety', 'Approvals by area'],
  secretProviders: ['safety', 'Secret providers'],
  activity: ['safety', 'Activity', 'dev'],
  codingAgents: ['coding', 'Coding engine'],
  engineSetup: ['coding', 'Engine setup'],
  codingAccounts: ['coding', 'Coding accounts'],
  outsideAgents: ['coding', 'Outside agents'],
  newSessions: ['coding/sessions', 'New sessions'],
  codingPermissions: ['coding/sessions', 'Permissions'],
  projects: ['coding/git', 'Projects'],
  gitHosts: ['coding/git', 'Git hosts'],
  connections: ['connections'],
  google: ['connections', 'Google Workspace'],
  skills: ['connections', 'Skills'],
  serving: ['backends'],
  devices: ['backends', 'Paired devices'],
  data: ['data'],
  backups: ['data', 'Backups'],
  libraryBackup: ['data', 'Library backup'],
  cloud: ['data', 'Tabs Cloud'],
  memoryFiles: ['data', 'Memory files'],
  services: ['advanced', 'Services'],
  advanced: ['advanced'],
  botComputerSetup: ['advanced', 'Setup'],
  unsignedPlugins: ['labs', undefined, 'dev'],
  context: ['advanced/tuning', 'Context', 'dev'],
  agentLoop: ['advanced/tuning', 'Agent loop', 'dev'],
  builtIn: ['advanced/engines', 'Built-in features', 'dev'],
  meetings: ['advanced/engines', 'Meetings', 'dev'],
  recentErrors: ['advanced/server', 'Recent errors', 'dev'],
} as const satisfies Record<string, readonly [SettingsPageId, string?, 'dev'?]>

export type SettingsPlace = keyof typeof SETTINGS_WHERE

const where = (k: SettingsPlace): string => {
  const [page, section, dev] = SETTINGS_WHERE[k] as readonly [SettingsPageId, string?, 'dev'?]
  return `Settings > ${SETTINGS_PAGE_LABELS[page]}${section ? ` > ${section}` : ''}${dev ? ' (Dev mode)' : ''}`
}

/** "Settings > Models > Connect" and so on, ready to drop into a sentence. */
export const SETTINGS_PATHS = Object.fromEntries((Object.keys(SETTINGS_WHERE) as SettingsPlace[]).map((k) => [k, where(k)])) as Record<SettingsPlace, string>

/** Where a capability's provider is picked: next to what it affects, else Advanced > Services. Bot computers: the page alone, because the choice sits in a different part of it on a Mac than elsewhere. */
const SLOT_WHERE: Partial<Record<string, SettingsPlace>> = { sandbox: 'advanced', browser: 'botsBrowser', transcriber: 'voice', 'credential-store': 'secretProviders', 'local-runtime': 'localModels' }
export const slotPath = (slot: string): string => SETTINGS_PATHS[SLOT_WHERE[slot] ?? 'services']
