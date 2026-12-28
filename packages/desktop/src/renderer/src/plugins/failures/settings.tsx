import type { SettingsBlock } from '../../pages/common'
import { SchemaSettings } from '../SchemaSettings'

/** The switch for automatic retries joins General > Background work. Its words come from the plugin's manifest. */
export const settingsPages: Record<string, SettingsBlock> = {
  retry: { page: 'general', group: 'background', Page: ({ save }) => <SchemaSettings id="failures" save={save} setting="autonomy.retry" /> },
}
