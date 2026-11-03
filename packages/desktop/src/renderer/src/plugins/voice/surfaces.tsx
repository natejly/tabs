import type { FC } from 'react'
import { VoiceHost } from '../../components/VoiceHost'
import { VoicePanel } from '../../components/VoicePanel'
import { VoiceAdvanced, VoiceSection } from '../../pages/SettingsVoice'

export const panels: Record<string, FC<{ agentId?: string }>> = {
  host: VoiceHost,
  widget: ({ agentId }) => (agentId ? <VoicePanel agentId={agentId} /> : null),
}
export const settingsSections: Record<string, FC> = { voice: VoiceSection, engines: VoiceAdvanced }
