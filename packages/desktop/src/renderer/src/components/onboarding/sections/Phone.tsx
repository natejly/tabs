import { useEffect } from 'react'
import { api } from '../../../api'
import { PairDevice } from '../../../plugins/devices/SettingsDevices'
import { Banner, Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { createShared } from './shared'
import type { SetupSection } from './types'
import './sections.css'

const phones = createShared(async () => (await api.devices()).filter((d) => d.kind === 'phone').map((d) => d.label))

function Body({ onDone }: { onDone(): void }) {
  const { data, error } = phones.use()
  const paired = !!data?.length
  // The phone pairs on its own side; watch for it while the row is open.
  useEffect(() => {
    if (paired) return
    const timer = setInterval(() => void phones.refresh(), 3000)
    return () => clearInterval(timer)
  }, [paired])
  return (
    <div className="sec-body sec-phone">
      {error && <Banner kind="error" onRetry={() => void phones.refresh()}>{error}</Banner>}
      {paired ? <p className="sec-ok" role="status">{t('Paired: {name}', { name: data.join(', ') })}</p> : (
        <ol className="sec-steps">
          <li>{t('Install the Tabs app on your phone, on the same private network as this computer.')}</li>
          <li>{t('Show a pairing code here.')}<PairDevice /></li>
          <li>{t('Scan it with the Tabs app. This row ticks when your phone is paired.')}</li>
        </ol>
      )}
      <div className="sec-actions"><Button size="sm" variant={paired ? 'primary' : 'secondary'} onClick={onDone}>{t('Done')}</Button></div>
    </div>
  )
}

export const phone: SetupSection = {
  id: 'phone',
  order: 50,
  title: () => t('Phone'),
  desc: () => t('Chat with your Bots from your phone.'),
  action: () => t('Pair'),
  needsAgent: true,
  useStatus: () => (phones.use().data?.length ? { done: true, text: t('Paired') } : { done: false }),
  Body,
}
