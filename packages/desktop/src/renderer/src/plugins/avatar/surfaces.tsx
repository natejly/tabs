import type { FC } from 'react'
import { Switch } from '../../ui'
import { SettingRow } from '../../pages/settingRow'
import { MiniAva, RailAva } from './AvatarPresence'
import { setAvatarPref, useAvatarPref } from './prefs'

export const panels: Record<string, FC<{ agentId?: string; mood?: 'thinking' | 'working' }>> = {
  rail: ({ agentId }) => (agentId ? <RailAva agentId={agentId} /> : null),
  mini: ({ agentId, mood }) => (agentId ? <MiniAva agentId={agentId} mood={mood} /> : null),
}

function PresenceSetting() {
  const on = useAvatarPref()
  return (
    <SettingRow setting="appearance.avatar" label="Animated avatar" desc="Bots show when they are working or need you. Off uses flat avatars.">
      <Switch checked={on} label="Animated avatar" onChange={setAvatarPref} />
    </SettingRow>
  )
}
export const settingsSections: Record<string, FC> = { presence: PresenceSetting }
