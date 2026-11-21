import type { FC } from 'react'
import { Switch } from '../../ui'
import { SettingRow } from '../../pages/settingRow'
import { MiniAva, RailAva } from './AvatarPresence'
import { setAvatarPref, useAvatarPref } from './prefs'

export const panels: Record<string, FC<{ agentId?: string }>> = {
  rail: ({ agentId }) => (agentId ? <RailAva agentId={agentId} /> : null),
  mini: ({ agentId }) => (agentId ? <MiniAva agentId={agentId} /> : null),
}

function PresenceSetting() {
  const on = useAvatarPref()
  return (
    <SettingRow setting="appearance.avatar" label="Animated avatar" desc="Shows each chat's state (working, needs you, error) in the sidebar, and a small Bot next to its status while it works. Off uses flat avatars. Reacts to the pointer (it looks at it, and you can drag to turn it); follows the system reduced-motion setting.">
      <Switch checked={on} label="Animated avatar" onChange={setAvatarPref} />
    </SettingRow>
  )
}
export const settingsSections: Record<string, FC> = { presence: PresenceSetting }
