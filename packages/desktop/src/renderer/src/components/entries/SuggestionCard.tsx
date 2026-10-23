import type { EntryBody } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { suggestionText } from '../../lib/apps'
import { Banner } from '../../ui'
import { Markdown } from '../Markdown'

type Suggestion = Extract<EntryBody, { kind: 'suggestion' }>
const STATUS = { accepted: 'Accepted', dismissed: 'Dismissed' } as const

/** A Bot's proposal (skill, Bot, crew, routine, app): read the full text, then Accept or Dismiss. */
export function SuggestionCard({ s }: { s: Suggestion }) {
  const { navigate, advancedMode } = useApp()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const text = suggestionText(s.payload)
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <div className={`suggestion${advancedMode && s.held ? ' held' : ''}`} role="group" aria-label={s.title}>
      <div className="approval-head">
        <strong className="approval-title">{s.title}</strong>
        {s.status !== 'open' && <span className={`badge ${s.status === 'accepted' ? 'ok' : ''}`}>{STATUS[s.status]}</span>}
      </div>
      {s.reason && <div className="approval-sub">{s.reason}</div>}
      {text && (
        <>
          <button type="button" className="btn sm ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Hide full text' : 'Show full text'}</button>
          {open && (s.payload.kind === 'skill' ? <div className="suggestion-text"><Markdown text={text} /></div> : <pre className="approval-detail">{text}</pre>)}
        </>
      )}
      {s.note && <div className="approval-sub">{s.note}</div>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {s.status === 'open' && (
        <div className="approval-actions">
          <button className="btn primary sm" disabled={busy} onClick={() => act(() => api.acceptSuggestion(s.suggestionId))}>Accept</button>
          <button className="btn sm" disabled={busy} onClick={() => act(() => api.dismissSuggestion(s.suggestionId))}>Dismiss</button>
        </div>
      )}
      {s.status === 'accepted' && s.payload.kind === 'integration' && s.note === 'needs connection' && (
        <div><button className="btn sm primary" onClick={() => navigate(`connect:${(s.payload as { pluginId: string }).pluginId}`)}>Connect</button></div>
      )}
      {s.status === 'accepted' && (s.payload.kind === 'skill' || (s.payload.kind === 'integration' && s.note !== 'needs connection')) && (
        <div><button className="btn sm ghost" onClick={() => navigate('apps')}>Open in Apps</button></div>
      )}
    </div>
  )
}
