import { useState } from 'react'
import { errText } from '../api'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { formatRelative } from '../lib/format'
import { KIND_LABEL, bannerText, bannerVisible, dismissItem, pending, resumeAll, resumeItem, snoozeBanner, useRecovery, type RecoveryItem, type RecoveryKind } from '../lib/recovery'
import { Banner, EmptyState, useNow } from '../ui'
import { Icon, type IconName } from './icons'

const KIND_ICON: Record<RecoveryKind, IconName> = { 'claude-code': 'code', turn: 'chat', worker: 'tool', task: 'check', routine: 'calendar' }

/** Shown above the main view while something was interrupted; "Later" hides it until next launch. */
export function RecoveryBanner() {
  const { items, later } = useRecovery()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!bannerVisible(items, later)) return null
  const n = pending(items).length
  const all = async () => {
    setBusy(true); setErr(null)
    try {
      const failed = (await resumeAll()).filter((r) => !r.ok)
      if (failed.length) setErr(`${failed.length} not resumed: ${failed[0]!.error ?? 'failed'}`)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Banner kind="warn" className="recovery-banner" retryLabel="Resume all" busy={busy} onRetry={all} onDismiss={snoozeBanner}>
      <>
        {bannerText(n)} {err && <span className="error-text">{err} </span>}
        <button type="button" className="btn sm ghost" onClick={() => emit('navigate', 'settings:routines')}>Review</button>
        <button type="button" className="btn sm ghost" onClick={snoozeBanner}>Later</button>
      </>
    </Banner>
  )
}

/** The Routines page section: one row per interrupted item. */
export function RecoveryPanel({ setting }: { setting?: string }) {
  const { items } = useRecovery()
  const { select } = useApp()
  const now = useNow(30_000)
  const rows = pending(items)
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const setErr = (id: string, m: string | null) => setErrs((e) => { const n = { ...e }; if (m) n[id] = m; else delete n[id]; return n })
  const act = async (it: RecoveryItem, f: (id: string) => Promise<void>) => {
    setBusy(it.id); setErr(it.id, null)
    try { await f(it.id) } catch (e) { setErr(it.id, errText(e)) } finally { setBusy(null) }
  }
  const all = async () => {
    setBusy('*')
    try {
      const next: Record<string, string> = {}
      for (const r of await resumeAll()) if (!r.ok) next[r.id] = r.error ?? 'Not resumed'
      setErrs(next)
    } catch (e) { setErrs({ '*': errText(e) }) } finally { setBusy(null) }
  }
  return (
    <section className="sec recovery-panel" aria-label="Interrupted work" data-setting={setting}>
      <div className="sec-head row" style={{ justifyContent: 'space-between' }}>
        <h2 className="sec-title">Interrupted work</h2>
        {rows.length > 1 && <button type="button" className="btn sm primary" disabled={busy !== null} onClick={() => void all()}>Resume all</button>}
      </div>
      {errs['*'] && <Banner kind="error">{errs['*']}</Banner>}
      {rows.length === 0 && <EmptyState title="Nothing was interrupted" />}
      {rows.map((it) => (
        <div key={it.id} className="row gap recovery-row" data-recovery-id={it.id}>
          <Icon name={KIND_ICON[it.kind]} size={16} />
          <div className="grow stack">
            <span className="item-title">{it.title} <span className="badge">{KIND_LABEL[it.kind]}</span></span>
            <span className="hint truncate">
              {it.agentId && it.agentName && <><button type="button" className="btn sm ghost" onClick={() => select(it.agentId!)}>{it.agentName}</button>{' · '}</>}
              {it.detail && <>{it.detail} · </>}
              {formatRelative(it.interruptedAt, now)}
            </span>
            {errs[it.id] && <span className="error-text" role="alert">{errs[it.id]}</span>}
          </div>
          <button type="button" className="btn sm primary" disabled={busy !== null} onClick={() => void act(it, resumeItem)}>Resume</button>
          <button type="button" className="btn sm" disabled={busy !== null} onClick={() => void act(it, dismissItem)}>Dismiss</button>
        </div>
      ))}
    </section>
  )
}
