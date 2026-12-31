import type { CodeSession } from '@tabs/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Banner, Button } from '../../../ui'
import { tabApi } from './api'
import { visible } from './clean'
import { t } from '../../../../../shared/i18n'

/** A question the agent asked without stopping: the work goes on; answering sends a message, Dismiss sends nothing. */
export function AsideCard({ sessionId, ask, onDone }: { sessionId: string; ask: NonNullable<CodeSession['asides']>[number]; onDone(): void }) {
  const [answers, setAnswers] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = (i: number, v: string) => setAnswers((a) => ask.questions.map((_, n) => (n === i ? v : a[n] ?? '')))
  const send = async (body?: string[]) => {
    setBusy(true); setErr(null)
    try { await tabApi.aside(sessionId, ask.id, body); onDone() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <section className="ct-question ct-aside g-card" data-testid="ct-aside" aria-label={t('Question from the agent')}>
      <header className="ct-plan-head"><strong className="truncate">{t('The agent asks, and keeps working')}</strong></header>
      {ask.questions.map((q, i) => (
        <div key={i} className="ct-q">
          <div className="ct-q-text">{visible(q.question)}</div>
          {q.options.length > 0 && <div className="ct-aside-opts" role="group" aria-label={visible(q.question)}>{q.options.map((o, n) => <Button key={n} size="sm" variant={answers[i] === o ? 'primary' : 'secondary'} aria-pressed={answers[i] === o} disabled={busy} onClick={() => set(i, o)}>{visible(o)}</Button>)}</div>}
          <input className="ct-plan-reason" aria-label={t('Your answer')} placeholder={t('Other…')} maxLength={500} value={q.options.includes(answers[i] ?? '') ? '' : answers[i] ?? ''} onChange={(e) => set(i, e.target.value)} />
        </div>
      ))}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="ct-plan-actions">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void send()}>{t('Dismiss')}</Button>
        <Button size="sm" variant="primary" disabled={busy || !answers.some((a) => a?.trim())} onClick={() => void send(ask.questions.map((_, i) => answers[i] ?? ''))}>{t('Send answer')}</Button>
      </div>
    </section>
  )
}
