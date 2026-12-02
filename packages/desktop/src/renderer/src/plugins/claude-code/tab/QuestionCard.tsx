import './plan.css'
import type { CodeQuestionCard } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Banner, Button, Checkbox, RadioGroup } from '../../../ui'
import { buildAnswers } from '../../core/widgets'
import { usePoll } from '../../coding/hooks'
import { tabApi } from './api'
import { visible } from './clean'

/** What the engine asks its owner (a Claude question, a Codex question, a post-restart resume card): options and a free-text box per question; the answer goes back to the engine. */
export function QuestionCard({ sessionId, entryId, onDone }: { sessionId: string; entryId: string; onDone(): void }) {
  const { data } = usePoll(() => tabApi.question(sessionId), 3000, entryId)
  if (!data || data.entryId !== entryId) return <p className="hint">Loading the question…</p>
  return <Form key={data.entryId} sessionId={sessionId} q={data} onDone={onDone} />
}

function Form({ sessionId, q, onDone }: { sessionId: string; q: CodeQuestionCard; onDone(): void }) {
  const [picks, setPicks] = useState<Record<string, string[]>>({})
  const [others, setOthers] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const answers = buildAnswers(q.questions, picks, others)
  const send = async (body: { answers?: string; dismiss?: boolean }) => {
    setBusy(true); setErr(null)
    try { await tabApi.answerQuestion(sessionId, { entryId: q.entryId, ...body }); onDone() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <section className="ct-question ct-askroot" data-testid="ct-question" aria-label="Question from the agent" tabIndex={-1}>
      <header className="ct-plan-head"><strong className="truncate">{visible(q.title)}</strong></header>
      {q.questions.map((x) => (
        <div key={x.id} className="ct-q">
          {x.header && <span className="ct-q-head">{visible(x.header)}</span>}
          <strong className="ct-q-text">{visible(x.question)}</strong>
          {x.multi
            ? x.options.map((o) => <Checkbox key={o.id} label={visible(o.label)} checked={(picks[x.id] ?? []).includes(o.id)} onChange={(on) => setPicks((p) => ({ ...p, [x.id]: on ? [...(p[x.id] ?? []), o.id] : (p[x.id] ?? []).filter((i) => i !== o.id) }))} />)
            : <RadioGroup label={visible(x.question)} value={picks[x.id]?.[0] ?? ''} options={x.options.map((o) => ({ value: o.id, label: visible(o.label) }))} onChange={(v) => setPicks((p) => ({ ...p, [x.id]: [v] }))} />}
          <input className="ct-plan-reason" aria-label={`Other answer for ${x.question}`} placeholder="Other…" maxLength={500} value={others[x.id] ?? ''} onChange={(e) => setOthers((p) => ({ ...p, [x.id]: e.target.value }))} />
        </div>
      ))}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="ct-plan-actions">
        <Button size="sm" variant="primary" disabled={busy || !answers || answers.length > 4000} onClick={() => answers && void send({ answers })}>{q.decided ? 'Override' : 'Send answer'}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void send({ dismiss: true })}>{q.decided ? 'Keep' : 'Dismiss'}</Button>
      </div>
    </section>
  )
}
