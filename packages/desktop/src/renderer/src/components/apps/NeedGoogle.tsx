import { useApp } from '../../context'
import { SettingRow } from '../../pages/settingRow'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** What a setting that works through Google shows while no account can be used: that one need, with its button. `onLeave` closes a page that covers Settings first. */
export function NeedGoogle({ onLeave }: { onLeave?(): void }) {
  const { navigate } = useApp()
  return (
    <SettingRow label={t('Google account')} desc={t('Needed first.')}>
      <Button size="sm" onClick={() => { onLeave?.(); navigate('connect:google') }}>{t('Connect account')}</Button>
    </SettingRow>
  )
}
