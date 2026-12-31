import type { EntryBody } from '@tabs/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { suggestionText } from '../../lib/apps'
import { suggestionPrefill, suggestionWhen } from '../../lib/routines'
import { Banner, Button } from '../../ui'
import { Markdown } from '../Markdown'
import { AddRoutineDialog } from '../AddRoutine'
import { t } from '../../../../shared/i18n'

type Suggestion = Extract<EntryBody, { kind: 'suggestion' }>
const STATUS = { accepted: 'Accepted', dismissed: 'Dismissed' } as const

/** A Bot's proposal (skill, Bot, crew, routine, app): read the full text, then Accept or Dismiss. */
export function SuggestionCard({ s }: { s: Suggestion }) {
  const { navigate, devMode, selectedId, agents } = useApp()
  const bot = agents.find((a) => a.id === selectedId && a.kind === 'bot') // the card sits in its Bot's chat; in a crew chat the dialog asks which Bot
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  const text = suggestionText(s.payload)
  // The stored title carries the raw cron; say it in words.
  const when = s.payload.kind === 'routine' ? suggestionWhen(s.payload) : null
  const title = s.payload.kind === 'routine' ? `New routine: ${s.payload.name}${when ? ` (${when})` : ''}` : s.title
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <div className={`suggestion g-card${devMode && s.held ? ' held' : ''}`} role="group" aria-label={title}>
      <div className="approval-head">
        <strong className="approval-title">{title}</strong>
        {s.status !== 'open' && <span className={`badge ${s.status === 'accepted' ? 'ok' : ''}`}>{STATUS[s.status]}</span>}
      </div>
      {s.reason && <div className="approval-sub">{s.reason}</div>}
      {text && (
        <>
          <Button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} variant="ghost" size="sm">{open ? t('Hide full text') : t('Show full text')}</Button>
          {open && (s.payload.kind === 'skill' ? <div className="suggestion-text"><Markdown text={text} /></div> : <pre className="approval-detail">{text}</pre>)}
        </>
      )}
      {s.note && <div className="approval-sub">{s.note}</div>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {s.status === 'open' && (
        <div className="approval-actions">
          <Button disabled={busy} onClick={() => act(() => api.dismissSuggestion(s.suggestionId))} size="sm">{t('Dismiss')}</Button>
          {s.payload.kind === 'routine' && <Button disabled={busy} onClick={() => setMaking(true)} size="sm">{t('Edit first')}</Button>}
          <Button disabled={busy} onClick={() => act(() => api.acceptSuggestion(s.suggestionId))} variant="primary" size="sm">{s.payload.kind === 'routine' ? t('Add routine') : t('Accept')}</Button>
        </div>
      )}
      {making && s.payload.kind === 'routine' && (
        // Owner-made, so no second approval; the card is settled once it is saved so Add routine cannot add a duplicate.
        <AddRoutineDialog agentId={bot?.id} initial={suggestionPrefill(s.payload)} onClose={() => setMaking(false)} onSaved={() => void api.dismissSuggestion(s.suggestionId).catch(() => {})} />
      )}
      {s.status === 'accepted' && s.payload.kind === 'integration' && s.note === 'needs connection' && (
        <div><Button onClick={() => navigate(`connect:${(s.payload as { pluginId: string }).pluginId}`)} variant="primary" size="sm">{t('Connect')}</Button></div>
      )}
      {s.status === 'accepted' && (s.payload.kind === 'skill' || (s.payload.kind === 'integration' && s.note !== 'needs connection')) && (
        <div><Button onClick={() => navigate('apps')} variant="ghost" size="sm">{t('Open in Apps')}</Button></div>
      )}
    </div>
  )
}
