import { useEffect, useState } from 'react'
import { api, errText, type GenUiItem } from '../../api'
import { useApp } from '../../context'
import type { ViewerProps } from '../../components/Viewer'
import { escClose, ViewerHeader } from '../../components/viewer/ViewerHeader'
import { ViewerError, ViewerGone, ViewerLoading } from '../../components/viewer/ViewerStates'
import { askConfirm, type MenuItem } from '../../ui'
import { GenUiHost } from './GenUiHost'
import { parseBui } from '@boathouse/protocol'
import { t } from '../../../../shared/i18n'

/** Side-panel tab for a generative UI. Version history through the header chip; source and warnings only in Dev mode. */
export function UiView({ item, ...host }: ViewerProps) {
  const { devMode } = useApp()
  const [ui, setUi] = useState<GenUiItem | null>(null)
  const [source, setSource] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [nonce, setNonce] = useState(0)
  useEffect(() => { setSource(false); setUi(null); setGone(false); setErr(null) }, [item.id])
  useEffect(() => { if (!devMode) setSource(false) }, [devMode])
  const restore = async (v: number) => { await api.restoreGenui(item.id, v); setNonce((n) => n + 1) }
  const remove = async () => {
    if (!await askConfirm({ title: t('Delete this UI?'), body: 'It is removed for good.', confirmLabel: t('Delete'), danger: true })) return
    try { await api.deleteGenui(item.id); setGone(true) } catch (e) { setErr(errText(e)) }
  }
  const warnings = devMode && ui ? parseBui(ui.spec, { complete: true }).warnings : []
  const title = ui?.title ?? item.title
  const menuItems: MenuItem[] = [
    ...(devMode ? [{ label: t('View source'), checked: source, onSelect: () => setSource((x) => !x) } as MenuItem] : []),
    { label: t('Delete'), icon: 'trash', danger: true, onSelect: () => void remove() },
  ]

  return (
    <div className="viewer" onKeyDown={escClose(host)}>
      <ViewerHeader {...host} item={item} kind="ui" title={title} version={ui?.version}
        history={{ load: () => api.genuiVersions(item.id), restore }} menuItems={menuItems} />
      {err && ui && <div className="viewer-err error-text" role="alert">{err}</div>}
      {ui?.tainted && <div className="gu-note pad">{t('Built from untrusted content')}</div>}
      <div className="viewer-body">
        {gone ? <ViewerGone kind="UI" />
          : err && !ui ? <ViewerError name={title} message={err} onRetry={() => { setErr(null); setNonce((n) => n + 1) }} />
          : source && devMode && ui ? (
            <>
              <pre className="viewer-source">{ui.spec}</pre>
              {warnings.length > 0 && <ul className="list pad" aria-label={t('Warnings')}>{warnings.map((w, i) => <li key={i} className="hint">{w.line ? `Line ${w.line}: ` : ''}{w.message}</li>)}</ul>}
            </>
          ) : (
            <>
              {!ui && !err && <ViewerLoading name={title} />}
              <div className="gu-panel" hidden={!ui}><GenUiHost key={nonce} id={item.id} version={item.version} onItem={setUi} onError={(e) => { if ((e as { status?: number })?.status === 404) setGone(true); else setErr(errText(e)) }} /></div>
            </>
          )}
      </div>
    </div>
  )
}
