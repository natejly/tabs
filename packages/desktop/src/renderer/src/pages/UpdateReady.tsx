import { emit } from '../lib/bus'
import { useUpdateReady } from '../lib/useUpdateReady'
import { Banner, Button } from '../ui'
import { t } from '../../../shared/i18n'

/** The top of every Settings page while an update is ready: the rail no longer has an Update tile, so Settings carries it. The button opens the same Update dialog (components/UpdateEverything.tsx). */
export function UpdateReady() {
  const upd = useUpdateReady()
  if (!upd.show) return null
  return (
    <Banner kind="info">
      {t('An update is ready for Tabs, your coding CLIs or your remote servers.')}{' '}
      <Button size="sm" variant="primary" onClick={() => emit('open-update')}>{t('Update')}</Button>
    </Banner>
  )
}
