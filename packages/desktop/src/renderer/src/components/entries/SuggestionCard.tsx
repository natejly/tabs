import type { EntryBody } from '@grokbot/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'

type Suggestion = Extract<EntryBody, { kind: 'suggestion' }>

/** Minimal suggestion card: title, the proposal (profile text), why, Accept / Dismiss. Server settles it via the entry update. */
export function SuggestionCard({ s }: { s: Suggestion }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const act = async (f: typeof api.acceptSuggestion) => {
    setBusy(true)
    setErr(null)
    try { await f(s.suggestionId) } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <div className="quiet-card" role="group" aria-label={s.title}>
      <span className="quiet-label">Suggestion</span>
      <strong className="truncate">{s.title}</strong>
      {s.payload.kind === 'profile' && <span className="pre-wrap">{s.payload.text}</span>}
      {s.reason && <span className="hint">{s.reason}</span>}
      <span className="spacer" />
      {s.status === 'open' ? (
        <>
          <button className="btn sm" disabled={busy} onClick={() => act(api.acceptSuggestion)}>Accept</button>
          <button className="btn sm ghost" disabled={busy} onClick={() => act(api.dismissSuggestion)}>Dismiss</button>
        </>
      ) : <span className="hint">{s.status === 'accepted' ? 'Accepted' : 'Dismissed'}{s.note ? ` · ${s.note}` : ''}</span>}
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}
