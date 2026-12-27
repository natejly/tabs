import { NotifySetup } from '../components/apps/NotifySetup'
import { useApp } from '../context'
import { PLAIN } from '../lib/plain'
import { Switch } from '../ui'
import { PageSections } from './blocks'
import type { PageProps, Save } from './common'
import { QuietHoursRow } from './QuietHoursRow'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

/** Settings > Notifications: when Tabs tells you something, and how. */
export function NotificationsPage(props: PageProps) {
  return <PageSections page="notifications" {...props} own={[
    { order: 10, node: <NotifySetup onChanged={() => {}} lead={<><PhoneAlertsSwitch save={props.save} /><QuietHoursRow /></>} /> },
  ]} />
}

/** The on/off switch at the head of the Phone alerts card (the ntfy setup is the rest of the card). Desktop notifications are not affected. */
function PhoneAlertsSwitch({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="general.notifications" label={t('Send alerts')} desc={PLAIN.notifyHint}>
      <Switch checked={settings.budget.ntfy} label={t('Send alerts')} onChange={(v) => void save({ budget: { ...settings.budget, ntfy: v } })} />
    </SettingRow>
  )
}
