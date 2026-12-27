import type { AppRow } from '@boathouse/protocol'
import { api } from '../../../api'
import { useApp } from '../../../context'
import { Banner, Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { AppIcon } from '../../apps/AppIcon'
import { ConnectButton } from '../../apps/ConnectButton'
import { skillBlurb } from '../../../lib/skillText'
import { connectableApps } from '../appsList'
import { createShared } from './shared'
import type { SetupSection } from './types'
import './sections.css'

const list = createShared(async () => connectableApps(await api.apps()))
const connected = (rows: AppRow[] | undefined): number => rows?.filter((r) => r.state === 'ready').length ?? 0

function Body({ onDone, onLeave }: { onDone(): void; onLeave?(): void }) {
  const { navigate } = useApp()
  const { data: rows, error } = list.use()
  // Some sign-ins live on the app's own page, which this one covers: close it first.
  const open = (to: string) => { onLeave?.(); navigate(to) }
  return (
    <div className="sec-body">
      {error && <Banner kind="error" onRetry={() => void list.refresh()}>{error}</Banner>}
      {!rows ? (!error && <p className="sec-note" role="status">{t('Looking for apps...')}</p>)
        : !rows.length ? <p className="sec-note" role="status">{t('Nothing to connect right now. You can add apps later in Settings, Connections.')}</p> : (
          <ul className="sec-list sec-apps" data-testid="setup-apps">
            {rows.map((r) => (
              <li key={r.id} className="sec-app" data-app={r.id}>
                <AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />
                <span className="sec-app-text"><b>{r.name}</b><span className="sec-note">{r.account?.label ?? skillBlurb(r.description)}</span></span>
                {r.state === 'ready' ? <span className="sec-ok">{t('Connected')}</span>
                  : r.connect?.kind === 'open' ? <Button size="sm" aria-label={`${t('Connect')} ${r.name}`} onClick={() => { const c = r.connect; if (c?.kind === 'open') open(c.target === 'app' ? `connect:${r.id}` : c.target) }}>{r.connect.label ?? t('Connect')}</Button>
                    : <ConnectButton quiet row={r} onChanged={() => void list.refresh()} onOpenApp={() => open(`connect:${r.id}`)} />}
              </li>
            ))}
          </ul>
        )}
      <div className="sec-actions"><Button size="sm" onClick={onDone}>{t('Done')}</Button></div>
    </div>
  )
}

export const apps: SetupSection = {
  id: 'apps',
  order: 40,
  title: () => t('Apps'),
  desc: () => t('Connect what you want Bots to use. Optional.'),
  action: () => t('Connect'),
  useStatus: () => {
    const n = connected(list.use().data)
    return n ? { done: true, text: t('{n} connected', { n }) } : { done: false }
  },
  Body,
}
