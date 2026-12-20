import type { SettingsBlock } from '../../pages/common'
import { VoicePage } from './SettingsVoice'

// Settings > Voice: the page belongs to the plugin, core only lists it.
export const settingsPages: Record<string, SettingsBlock> = {
  voice: { page: 'voice', Page: ({ save }) => <VoicePage save={save} /> },
}
