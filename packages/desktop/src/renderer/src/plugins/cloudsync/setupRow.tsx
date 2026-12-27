import { createShared } from '../../components/onboarding/sections/shared'
import type { SetupSection } from '../../components/onboarding/sections/types'
import { Banner, Button, Spinner } from '../../ui'
import { t } from '../../../../shared/i18n'
import { cloudApi } from './api'
import { Setup } from './CloudSyncView'

const cloud = createShared(cloudApi.get)

function Body({ onDone, onLeave }: { onDone(): void; onLeave?(): void }) {
  const { data: st, error } = cloud.use()
  return (
    <div className="sec-body">
      {error && <Banner kind="error" onRetry={() => void cloud.refresh()}>{error}</Banner>}
      {st ? st.connected ? <p className="sec-ok" role="status">{t('Connected')}</p> : <Setup st={st} onState={() => void cloud.refresh()} onLeave={onLeave} /> : !error && <Spinner label={t('Loading…')} />}
      <div className="sec-actions"><Button size="sm" variant={st?.connected ? 'primary' : 'secondary'} onClick={onDone}>{st?.connected ? t('Done') : t('Later')}</Button></div>
    </div>
  )
}

export const cloudRow: SetupSection = {
  id: 'cloud',
  order: 55,
  title: () => t('Sync and back up'),
  desc: () => t('Keep coding sessions in step across your computers. Optional and free.'),
  action: () => t('Set up'),
  needsAgent: true,
  useStatus: () => (cloud.use().data?.connected ? { done: true, text: t('Connected') } : { done: false }),
  Body,
}
