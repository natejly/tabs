import { useEffect, useState, type ReactNode } from 'react'
import { api, errText, type GenUiItem } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import type { PanelItem } from '../../lib/panel'
import { Skeleton, useNow } from '../../ui'
import { GenUiHost } from '../genui/GenUiHost'
import { ActionButton } from '../../widgets/kit'
import { parseBui } from '@boathouse/protocol'

type Versions = Awaited<ReturnType<typeof api.genuiVersions>>

/** Side-panel tab for a generative UI. Version history for everyone; source and warnings only in Tweaker mode. */
export function UiView({ item, onClose, actions }: { item: PanelItem; onClose?: () => void; actions?: ReactNode }) {
  const { advancedMode } = useApp()
  const now = useNow(60_000)
  const [ui, setUi] = useState<GenUiItem | null>(null)
  const [mode, setMode] = useState<'view' | 'source' | 'history'>('view')
  const [versions, setVersions] = useState<Versions | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [nonce, setNonce] = useState(0)
  useEffect(() => { setMode('view'); setUi(null); setGone(false) }, [item.id])
  useEffect(() => { if (!advancedMode && mode === 'source') setMode('view') }, [advancedMode, mode])
  useEffect(() => {
    if (mode === 'history') api.genuiVersions(item.id).then(setVersions).catch((e) => setErr(errText(e)))
  }, [mode, item.id, ui?.version])
  const toggle = (m: 'source' | 'history') => setMode((cur) => (cur === m ? 'view' : m))
  const restore = async (v: number) => {
    try { await api.restoreGenui(item.id, v); setNonce((n) => n + 1); setMode('view') } catch (e) { setErr(errText(e)) }
  }
  const remove = async () => {
    try { await api.deleteGenui(item.id); setGone(true) } catch (e) { setErr(errText(e)) }
  }
  const warnings = advancedMode && ui ? parseBui(ui.spec, { complete: true }).warnings : []
  const title = ui?.title ?? item.title

  return (
    <div className="viewer">
      <header className="viewer-head">
        <strong className="truncate grow" title={title}>{title}</strong>
        <span className="badge">UI</span>
        {ui && <span className="badge tnum">v{ui.version}</span>}
        <button className="btn sm ghost" aria-pressed={mode === 'history'} onClick={() => toggle('history')}>History</button>
        {advancedMode && <button className="btn sm ghost" aria-pressed={mode === 'source'} disabled={!ui} onClick={() => toggle('source')}>View source</button>}
        <ActionButton label="Delete" confirm onClick={() => void remove()} />
        {actions}
        {onClose && <button className="btn sm ghost" onClick={onClose}>Close</button>}
      </header>
      {err && <div className="viewer-err error-text" role="alert">{err}</div>}
      {ui?.tainted && <div className="gu-note pad">Built from untrusted content</div>}
      <div className="viewer-body">
        {gone ? <p className="hint pad">This UI was deleted.</p>
          : mode === 'source' && advancedMode && ui ? (
            <>
              <pre className="viewer-source">{ui.spec}</pre>
              {warnings.length > 0 && <ul className="list pad" aria-label="Warnings">{warnings.map((w, i) => <li key={i} className="hint">{w.line ? `Line ${w.line}: ` : ''}{w.message}</li>)}</ul>}
            </>
          ) : mode === 'history' ? (
            <ul className="list viewer-history">
              {versions === null ? <li><Skeleton lines={3} /></li> : versions.map((v) => (
                <li key={v.version} className="row gap">
                  <span className="tnum">v{v.version}</span>
                  <span className="hint grow truncate">{v.author} · {formatRelative(v.createdAt, now)}</span>
                  {v.version === ui?.version ? <span className="hint">Current</span> : <button className="btn sm ghost" onClick={() => void restore(v.version)}>Restore</button>}
                </li>
              ))}
            </ul>
          ) : <div className="gu-panel"><GenUiHost key={nonce} id={item.id} version={item.version} onItem={setUi} onError={(e) => { if ((e as { status?: number })?.status === 404) setGone(true) }} /></div>}
      </div>
    </div>
  )
}
