import type { FC } from 'react'
import { VoiceHost } from './VoiceHost'
import { VoicePanel } from './VoicePanel'
import { VoiceAdvanced, VoiceMore, VoiceSection } from './SettingsVoice'
import { MacPermissions } from './MacPermissions'

export const panels: Record<string, FC<{ agentId?: string }>> = {
  host: VoiceHost,
  widget: ({ agentId }) => (agentId ? <VoicePanel agentId={agentId} /> : null),
}
export const settingsSections: Record<string, FC> = { voice: VoiceSection, permissions: MacPermissions, more: VoiceMore, engines: VoiceAdvanced }
