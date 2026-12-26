import { useState } from 'react'
import { errText } from '../api'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { formatRelative } from '../lib/format'
import { KIND_LABEL, bannerText, bannerVisible, dismissItem, pending, resumeAll, resumeItem, snoozeBanner, useRecovery, type RecoveryItem, type RecoveryKind } from '../lib/recovery'
import { Sec } from '../pages/common'
import { Banner, useNow, Button } from '../ui'
import { Icon, type IconName } from './icons'
import { t } from '../../../shared/i18n'

const KIND_ICON: Record<RecoveryKind, IconName> = { 'claude-code': 'code', turn: 'chat', worker: 'tool', task: 'check', routine: 'calendar' }

/** Shown above the main view while something was interrupted; "Later" hides it until next launch. */
export function RecoveryBanner() {
  const { items, later } = useRecovery()
  const { agents, setEditor } = useApp()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!bannerVisible(items, later)) return null
  const n = pending(items).length
  // A Bot's page lists only its own work, so Review opens a Bot that has some.
  const review = () => {
    const bot = agents.find((a) => pending(items).some((i) => i.agentId === a.id))
    if (bot) setEditor({ agent: bot, tab: 'routines' }); else emit('navigate', 'settings:bots')
  }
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
        <Button type="button" onClick={review} variant="ghost" size="sm">{t('Review')}</Button>
        <Button type="button" onClick={snoozeBanner} variant="ghost" size="sm">{t('Later')}</Button>
      </>
    </Banner>
  )
}

/** The Routines page section: one row per interrupted item; with `agentId`, that Bot's own and any that belongs to no Bot. */
export function RecoveryPanel({ setting, agentId }: { setting?: string; agentId?: string }) {
  const { items } = useRecovery()
  const { select } = useApp()
  const now = useNow(30_000)
  const rows = pending(items).filter((i) => !agentId || !i.agentId || i.agentId === agentId)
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
      // One Bot's panel resumes only that Bot's rows.
      if (agentId) for (const it of rows) await resumeItem(it.id).catch((e) => { next[it.id] = errText(e) })
      else for (const r of await resumeAll()) if (!r.ok) next[r.id] = r.error ?? 'Not resumed'
      setErrs(next)
    } catch (e) { setErrs({ '*': errText(e) }) } finally { setBusy(null) }
  }
  if (rows.length === 0) return null // only shown while something was interrupted
  return (
    <Sec title={t('Interrupted work')} setting={setting}>
      {errs['*'] && <Banner kind="error">{errs['*']}</Banner>}
      {rows.length > 1 && <div className="row"><span className="grow" /><Button type="button" disabled={busy !== null} onClick={() => void all()} variant="primary" size="sm">{t('Resume all')}</Button></div>}
      {rows.map((it) => (
        <div key={it.id} className="row gap recovery-row" data-recovery-id={it.id}>
          <Icon name={KIND_ICON[it.kind]} size={16} />
          <div className="grow stack">
            <span className="item-title">{it.title} <span className="badge">{KIND_LABEL[it.kind]}</span></span>
            <span className="hint truncate">
              {it.agentId && it.agentName && <><Button type="button" onClick={() => select(it.agentId!)} variant="ghost" size="sm">{it.agentName}</Button>{' · '}</>}
              {it.detail && <>{it.detail} · </>}
              {formatRelative(it.interruptedAt, now)}
            </span>
            {errs[it.id] && <span className="error-text" role="alert">{errs[it.id]}</span>}
          </div>
          <Button type="button" disabled={busy !== null} onClick={() => void act(it, resumeItem)} variant="primary" size="sm">{t('Resume')}</Button>
          <Button type="button" disabled={busy !== null} onClick={() => void act(it, dismissItem)} size="sm">{t('Dismiss')}</Button>
        </div>
      ))}
    </Sec>
  )
}
