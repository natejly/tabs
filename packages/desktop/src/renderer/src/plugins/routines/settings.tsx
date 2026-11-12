import type { SettingsBlock } from '../../pages/common'
import { Routines } from './Routines'
import { ProactiveSec } from './ScheduleSettings'

export const settingsPages: Record<string, SettingsBlock> = {
  routines: { page: 'bots', order: 0, Page: () => <Routines /> },
  checkins: { page: 'bots', order: 2, Page: ({ save }) => <ProactiveSec save={save} /> },
}
