import type { Entry } from '@boathouse/protocol'
import type { FC } from 'react'
import { Switch } from '../../ui'
import { SettingRow } from '../../pages/settingRow'
import { AvatarPresence } from './AvatarPresence'
import { setAvatarPref, useAvatarPref } from './prefs'

export const panels: Record<string, FC<{ agentId?: string; entries?: Entry[] }>> = {
  presence: ({ agentId, entries }) => (agentId ? <AvatarPresence agentId={agentId} entries={entries} /> : null),
}

function PresenceSetting() {
  const on = useAvatarPref()
  return (
    <SettingRow label="Animated avatar" desc="Shows the Bot's mood beside the chat. Display only; follows the system reduced-motion setting.">
      <Switch checked={on} label="Animated avatar" onChange={setAvatarPref} />
    </SettingRow>
  )
}
export const settingsSections: Record<string, FC> = { presence: PresenceSetting }
