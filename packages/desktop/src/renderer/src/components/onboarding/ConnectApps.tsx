import type { AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { AppIcon } from '../apps/AppIcon'
import { ConnectButton } from '../apps/ConnectButton'
import { pillOf } from '../../lib/apps'
import { Card } from '../../pages/Apps'
import { Button } from '../../ui'
import { connectableApps } from './appsList'
import { t } from '../../../../shared/i18n'

/** Step 4: the same app cards as Apps, each with its state and its one Connect button. Nothing is required; "Do this later" moves on. */
export function ConnectApps({ onNext, onLater, onOpenApp }: { onNext(): void; onLater(): void; /** An app whose connect flow lives on its own page: leave the wizard for it (Resume setup comes back). */ onOpenApp(id: string): void }) {
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const load = useCallback(() => { api.apps().then((r) => setRows(connectableApps(r))).catch(() => setRows((x) => x ?? [])) }, [])
  useEffect(load, [load])
  const any = rows?.some((r) => r.state === 'ready') ?? false
  return (
    <div className="setup-col" style={{ width: 640 }}>
      <div className="setup-title"><h1>{t('Connect your apps')}</h1><p>{t('Optional. Connect what you want Bots to use now. When something later needs an app, your Bot asks and shows a Connect button.')}</p></div>
      {rows === null ? <p className="setup-note" role="status">{t('Looking for apps...')}</p> : rows.length === 0 ? <p className="setup-note" role="status">{t('Nothing to connect right now. You can add apps later in Settings, Connections.')}</p> : (
        <div className="app-grid" data-testid="setup-apps">
          {rows.map((r) => {
            const p = pillOf(r)
            return <Card key={r.id} icon={<AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />} title={r.name} desc={r.description} pill={r.state === 'ready' ? 'Connected' : p.label} tone={r.state === 'ready' ? 'ok' : p.tone} sub={r.account?.label} onClick={() => onOpenApp(r.id)}
              footer={r.connect && r.state === 'needs_connection' ? <ConnectButton row={r} onChanged={load} onOpenApp={() => onOpenApp(r.id)} /> : undefined} />
          })}
        </div>
      )}
      <div className="setup-nav">
        <Button variant="ghost" className="setup-quiet" onClick={onLater}>{t('Do this later')}</Button>
        <Button variant="primary" className="setup-primary" onClick={onNext}>{any ? t('Continue') : t('Continue without apps')}</Button>
      </div>
    </div>
  )
}
