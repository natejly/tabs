import type { AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { req } from '../../api'
import { useApp } from '../../context'
import { openItem } from '../../lib/stage'
import { ErrorBanner, Sec } from '../../pages/common'
import { SchemaSettings } from '../SchemaSettings'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

interface Running { agentId: string; name: string; held: boolean; url: string }

/** Apps > Boathouse browser: its settings, and the Bots whose browser is open right now (show the window, take control, hand back, close). */
export function BrowserView(_: { plugin: AppRow; onChanged(): void }) {
  const { patchSettings, select } = useApp()
  const [list, setList] = useState<Running[]>([])
  const [err, setErr] = useState<unknown>(null)
  const [saveErr, setSaveErr] = useState<unknown>(null)
  const save = (patch: Parameters<typeof patchSettings>[0]) => { setSaveErr(null); return patchSettings(patch).catch(setSaveErr) } // context reverts the control; this says why
  const load = useCallback(() => { req<{ browsers: Running[] }>('GET', '/api/boathouse-browser/status').then((r) => setList(r.browsers)).catch(setErr) }, [])
  const viewActive = useViewActive()
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(load, 3000); return () => clearInterval(t) }, [load, viewActive])
  const post = (id: string, path: string, body?: unknown) => { setErr(null); req('POST', `/api/boathouse-browser/${id}/${path}`, body).then(load).catch(setErr) }
  return (
    <>
      <Sec title={t('Tabs browser')}>
        <ErrorBanner error={saveErr} onDismiss={() => setSaveErr(null)} />
        <SchemaSettings id="boathouse-browser" save={save} />
      </Sec>
      <Sec title={t('Open now')}>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {list.length === 0 && <p className="hint card">{t('No Bot has its browser open. It starts the first time a Bot uses it.')}</p>}
        {list.map((b) => (
          <div key={b.agentId} className="card row gap wrap">
            <div className="grow"><strong>{b.name || t('Bot')}</strong><div className="hint">{b.held ? t('You have control. The Bot is waiting.') : b.url || t('Blank page')}</div></div>
            <button className="btn sm" onClick={() => { openItem({ kind: 'browser', ref: b.agentId, botId: b.agentId, title: t('Browser') }); select(b.agentId) }}>{t('Open on the Stage')}</button>
            <button className="btn sm" onClick={() => post(b.agentId, 'show')}>{t('Show window')}</button>
            {b.held ? <button className="btn sm primary" onClick={() => post(b.agentId, 'control', { on: false })}>{t('Hand back')}</button> : <button className="btn sm" onClick={() => post(b.agentId, 'control', { on: true })}>{t('Take control')}</button>}
            <button className="btn sm danger" onClick={() => post(b.agentId, 'stop')}>{t('Close')}</button>
          </div>
        ))}
      </Sec>
    </>
  )
}
