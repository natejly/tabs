import type { FC } from 'react'
import type { IconName } from '../../components/icons'
import type { Save } from '../../pages/common'
import { Routines } from './Routines'
import { ScheduleSettings } from './ScheduleSettings'

export const settingsPages: Record<string, { label: string; icon: IconName; Page: FC<{ save: Save; devMode: boolean }> }> = {
  routines: { label: 'Routines', icon: 'routines', Page: ({ save }) => <><Routines /><ScheduleSettings save={save} /></> },
}
