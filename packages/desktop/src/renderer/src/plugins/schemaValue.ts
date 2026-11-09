import type { Settings, SettingsSchema } from '@boathouse/protocol'

type Field = SettingsSchema['fields'][number]

/** Same rule as the server's pluginSetting: a flat legacy key (an older build may have written it) wins, else plugins[id][key], else the default. */
export const fieldValue = (s: Pick<Settings, 'plugins'> & Record<string, unknown>, id: string, f: Field): unknown =>
  (f.legacy ? s[f.legacy] : undefined) ?? s.plugins?.[id]?.[f.key] ?? f.default
