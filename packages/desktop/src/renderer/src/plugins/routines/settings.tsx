import type { SettingsBlock } from '../../pages/common'
import { Routines } from './Routines'
import { ProactiveSec } from './ScheduleSettings'

export const settingsPages: Record<string, SettingsBlock> = {
  routines: { page: 'bots', Page: () => <Routines /> },
  checkins: { page: 'notifications', Page: ({ save }) => <ProactiveSec save={save} /> },
}
