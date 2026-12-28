import './plan.css'
import type { CodeAttachmentRef, CodeQuestionCard } from '@tabs/protocol'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { errText } from '../../../api'
import { Banner, Button, Checkbox, RadioGroup } from '../../../ui'
import { buildAnswers } from '../../core/widgets'
import { usePoll } from '../../coding/hooks'
import { tabApi } from './api'
import { visible } from './clean'
import { PlainMarkdown } from './PlainMarkdown'
import { t } from '../../../../../shared/i18n'

/** What the engine asks its owner (a Claude question, a Codex question, a post-restart resume card): options and a free-text box per question; the answer goes back to the engine. */
export function QuestionCard({ sessionId, entryId, onDone }: { sessionId: string; entryId: string; onDone(): void }) {
  const { data } = usePoll(() => tabApi.question(sessionId), 3000, entryId)
  if (!data || data.entryId !== entryId) return <p className="hint">{t('Loading the question…')}</p>
  return <Form key={data.entryId} sessionId={sessionId} q={data} onDone={onDone} />
}

function Form({ sessionId, q, onDone }: { sessionId: string; q: CodeQuestionCard; onDone(): void }) {
  const [picks, setPicks] = useState<Record<string, string[]>>({})
  const [others, setOthers] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [folded, setFolded] = useState(false) // the panel collapses to its header
  const [files, setFiles] = useState<Record<string, CodeAttachmentRef[]>>({}) // per question: files attached to its answer
  const [up, setUp] = useState(0)
  const pickFile = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const last = q.questions.length - 1
  const x = q.questions[Math.min(step, last)]!
  const base = buildAnswers(q.questions, picks, others)
  const answers = base && JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(base) as Record<string, object>).map(([id, a]) => [id, files[id]?.length ? { ...a, files: files[id]!.map((f) => f.id) } : a])))
  const total = Object.values(files).reduce((n, l) => n + l.length, 0)
  const attach = async (list: File[]) => {
    const room = Math.max(0, 100 - total)
    setErr(list.length > room ? t('An answer takes at most 100 files, so the rest were not attached.') : null)
    for (const f of list.slice(0, room)) {
      setUp((n) => n + 1)
      try { const ref = await tabApi.upload(sessionId, f); setFiles((p) => ({ ...p, [x.id]: [...(p[x.id] ?? []), ref] })) } catch (e) { setErr(errText(e)) } finally { setUp((n) => n - 1) }
    }
  }
  const detach = (qid: string, id: string) => { setFiles((p) => ({ ...p, [qid]: (p[qid] ?? []).filter((f) => f.id !== id) })); void tabApi.unattach(sessionId, id).catch(() => undefined) }
  const asks = x.id !== 'decision' // the engine's own question is the card's title; the card after a restart (server: resumeQuestion) has a title of its own over what it asks
  const here = (picks[x.id]?.length ?? 0) > 0 || (others[x.id] ?? '').trim() !== ''
  const send = async (body: { answers?: string; dismiss?: boolean }) => {
    setBusy(true); setErr(null)
    try { await tabApi.answerQuestion(sessionId, { entryId: q.entryId, ...body }); onDone() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  const pick = (id: string) => {
    if (x.multi) return setPicks((p) => ({ ...p, [x.id]: (p[x.id] ?? []).includes(id) ? (p[x.id] ?? []).filter((i) => i !== id) : [...(p[x.id] ?? []), id] }))
    setPicks((p) => ({ ...p, [x.id]: [id] }))
    if (step < last) { clearTimeout(timer.current); timer.current = setTimeout(() => setStep((n) => Math.min(n + 1, last)), 200) } // a single choice moves on by itself
  }
  const onKey = (e: KeyboardEvent) => { // 1-9 pick the nth option unless a text box has the key
    if (e.target instanceof HTMLInputElement && e.target.type === 'text' || e.metaKey || e.ctrlKey || e.altKey) return
    const o = /^[1-9]$/.test(e.key) ? x.options[Number(e.key) - 1] : undefined
    if (o) { e.preventDefault(); pick(o.id) }
  }
  return (
    <section className="ct-question ct-askroot g-card waits" data-testid="ct-question" aria-label={t('Question from the agent')} tabIndex={-1} onKeyDown={onKey}>
      <header className="ct-plan-head">{asks ? folded ? <strong className="truncate">{visible(x.question)}</strong> : <div className="ct-q-title"><PlainMarkdown text={visible(x.question)} /></div> : <strong>{visible(q.title)}</strong>}{last > 0 && <span className="ct-q-head">{t('{v0} of {v1}', { v0: step + 1, v1: last + 1 })}</span>}<Button size="sm" variant="ghost" aria-expanded={!folded} onClick={() => setFolded(!folded)}>{folded ? t('Expand') : t('Collapse')}</Button></header>
      {!folded && <><div key={x.id} className="ct-q">
        {!asks && <div className="ct-q-text"><PlainMarkdown text={visible(x.question)} /></div>}
        {x.multi
          ? x.options.map((o, n) => <Checkbox key={o.id} label={`${n < 9 ? `${n + 1}. ` : ''}${visible(o.label)}`} checked={(picks[x.id] ?? []).includes(o.id)} onChange={() => pick(o.id)} />)
          : <RadioGroup label={visible(x.question)} value={picks[x.id]?.[0] ?? ''} options={x.options.map((o, n) => ({ value: o.id, label: `${n < 9 ? `${n + 1}. ` : ''}${visible(o.label)}` }))} onChange={pick} />}
        <input className="ct-plan-reason" aria-label={`Other answer for ${x.question}`} placeholder={t('Other…')} maxLength={500} value={others[x.id] ?? ''} onChange={(e) => setOthers((p) => ({ ...p, [x.id]: e.target.value }))} onPaste={(e) => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); void attach(fs) } }} />
        <div className="ct-q-files">
          <input ref={pickFile} type="file" multiple hidden aria-label={t('Attach files to this answer')} onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = '' }} />
          <Button size="sm" variant="ghost" disabled={busy || total >= 100} onClick={() => pickFile.current?.click()}>{t('Attach files')}</Button>
          {up > 0 && <span className="ct-q-head">{t('Uploading…')}</span>}
          {(files[x.id] ?? []).map((f) => <span key={f.id} className="ct-q-head">{visible(f.name)} <Button size="sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => detach(x.id, f.id)}>×</Button></span>)}
        </div>
      </div>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="ct-plan-actions">
        {step > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { clearTimeout(timer.current); setStep(step - 1) }}>{t('Previous')}</Button>}
        {step < last
          ? <Button size="sm" variant="primary" disabled={busy || !here} onClick={() => setStep(step + 1)}>{t('Next')}</Button>
          : <Button size="sm" variant="primary" disabled={busy || up > 0 || !answers || answers.length > 12_000} onClick={() => answers && void send({ answers })}>{q.decided ? t('Override') : t('Send answer')}</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void send({ dismiss: true })}>{q.decided ? t('Keep') : t('Dismiss')}</Button>
      </div></>}
    </section>
  )
}
