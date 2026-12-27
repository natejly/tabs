import { useApp } from '../../context'
import { Sec, type PageProps, type SettingsBlock } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Switch } from '../../ui'
import { CheckInsRow } from './ScheduleSettings'
import { t } from '../../../../shared/i18n'

/** What may start a routine. The routines themselves are on each Bot. */
function RoutineTriggers({ save }: PageProps) {
  const { settings } = useApp()
  return (
    <Sec title={t('Routines')}>
      <SettingRow setting="health.webhooks" label={t('Let other apps start routines')} desc={t('By opening a private link.')}>
        <Switch checked={settings.allowWebhooks !== false} label={t('Let other apps start routines')} onChange={(v) => void save({ allowWebhooks: v })} />
      </SettingRow>
    </Sec>
  )
}

function MoreForRoutines({ save }: PageProps) {
  const { settings } = useApp()
  return (
    <Sec title={t('More for routines')}>
      <SettingRow setting="health.hold-webhooks" label={t('Replay held webhooks')} desc={t('Run webhooks your relay saved while this computer was off.')}>
        <Switch checked={settings.holdWebhooks === true} label={t('Replay held webhooks')} onChange={(v) => void save({ holdWebhooks: v })} />
      </SettingRow>
      <SettingRow setting="health.gate-scripts" label={t('Gate scripts on routines')} desc={t('A shell command on this computer can skip a timed run.')}>
        <Switch checked={settings.routineGateScripts === true} label={t('Gate scripts on routines')} onChange={(v) => void save({ routineGateScripts: v })} />
      </SettingRow>
    </Sec>
  )
}

// Routines and saved jobs are on each Bot (the Bot editor's Routines tab). General has the check-in switch, in Background work, and what may start a routine.
export const settingsPages: Record<string, SettingsBlock> = {
  checkIns: { page: 'general', group: 'background', Page: () => <CheckInsRow /> },
  triggers: { page: 'general', order: 30, Page: RoutineTriggers },
  triggersMore: { page: 'general', order: 70, more: true, Page: MoreForRoutines },
}
