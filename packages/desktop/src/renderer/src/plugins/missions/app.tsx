import type { AppRow, MissionView } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useStreamActive } from '../../components/KeepAlive'
import { useEvents } from '../../useEvents'
import { ErrorBanner, Sec } from '../../pages/common'
import { Button, Switch } from '../../ui'
import { ActionButton, Chip, Meta, Row } from '../../widgets/kit'
import { controls, NEED_ACTIONS, progress, sortMissions, STATUS, STEP, stepFacts, usd } from './lib'
import { t, localeTag } from '../../../../shared/i18n'
import { clock } from '../../lib/timeFormat'

function Mission({ m, run }: { m: MissionView; run: (p: Promise<unknown>) => void }) {
  const [open, setOpen] = useState(m.status === 'needs_you' || m.status === 'review_plan')
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const c = controls(m), s = STATUS[m.status]
  const answer = (action: string, body?: Record<string, unknown>) => run(api.missionAnswer(m.id, action, body))
  return (
    <li className="wg-card">
      <Row>
        <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide') : t('Show')}</Button>
        <strong className="wg-title truncate">{m.title}</strong><Chip tone={s.tone}>{s.label}</Chip>
      </Row>
      <Meta>{t('{v0} · {v1} used ({v2} today)', { v0: progress(m), v1: usd(m.spentUsd), v2: usd(m.spentTodayUsd) })}</Meta>
      {m.need && (
        <>
          <Meta>{m.need.text}</Meta>
          {asking && <textarea className="input" rows={2} maxLength={1000} aria-label={t('What should change')} value={note} onChange={(e) => setNote(e.target.value)} />}
          <div className="wg-actions">
            {/* an older server may still send a need this app has no buttons for */}
            {(NEED_ACTIONS[m.need.kind] ?? []).map((a, i) => a.note
              ? <Button key={a.id} type="button" size="sm" disabled={asking && !note.trim()} onClick={() => { if (!asking) return setAsking(true); answer(a.id, { note: note.trim() }); setAsking(false); setNote('') }}>{asking ? t('Send') : a.label}</Button>
              : <ActionButton key={a.id} label={a.label} confirm={a.confirm} primary={i === 0} onClick={() => answer(a.id)} />)}
          </div>
        </>
      )}
      <Switch checked={!!m.autoResume?.on} disabled={m.status === 'done' || m.status === 'stopped'} onChange={(on) => run(api.missionPatch(m.id, { autoResume: on }))} label={t('Try again by itself after 5, 20 and 80 minutes if a step fails')} showLabel />
      {m.autoResume?.on && m.autoResume.nextAt !== undefined && <Meta>{`Trying again at ${clock(m.autoResume.nextAt, { hour: 'numeric', minute: '2-digit' })}`}</Meta>}
      <div className="wg-actions">
        {c.pause && <Button type="button" size="sm" onClick={() => run(api.missionAct(m.id, 'pause'))}>{t('Pause')}</Button>}
        {c.resume && !m.need && <Button type="button" size="sm" variant="primary" onClick={() => run(api.missionAct(m.id, 'resume'))}>{t('Resume')}</Button>}
        {c.stop && !m.need && <ActionButton label={t('Stop')} confirm onClick={() => run(api.missionAct(m.id, 'stop', { confirm: true }))} />}
      </div>
      {open && (
        <>
          <Meta>{m.goal}</Meta>
          <ol className="list">
            {m.plan.map((st) => (
              <li key={st.id}>
                <Row><span className="grow truncate">{st.title}</span><Chip tone={STEP[st.status].tone}>{STEP[st.status].label}</Chip></Row>
                {stepFacts(st) && <Meta>{stepFacts(st)}</Meta>}
                {st.waitMerged && <Meta><a href={st.waitMerged.url} target="_blank" rel="noreferrer">{st.waitMerged.url}</a></Meta>}
                {st.question && !st.question.ended && <Meta>{t('Asking you: {text} (answer it in the crew chat)', { text: st.question.text })}</Meta>}
                {st.question?.ended === 'answered' && <Meta>{`You answered "${st.question.answer}"${st.question.reason ? ` because ${st.question.reason}` : ''}${st.question.answeredAt ? ` at ${clock(st.question.answeredAt, { hour: 'numeric', minute: '2-digit' })}` : ''}`}</Meta>}
                {st.error && <Meta>{st.error}</Meta>}
              </li>
            ))}
          </ol>
        </>
      )}
    </li>
  )
}

/** The Mission view: every mission with its steps and status, and the owner's pause, resume, stop and answer controls. */
export function MissionsView({ plugin }: { plugin: AppRow }) {
  const [rows, setRows] = useState<MissionView[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { api.missions().then((r) => { setRows(r); setErr(null) }).catch(setErr) }, [])
  useEffect(load, [load])
  useEvents({ enabled: useStreamActive(), onOpen: load, onMessage: (e) => { if (e.channel === 'missions') setRows((p) => p && (p.some((x) => x.id === e.data.id) ? p.map((x) => (x.id === e.data.id ? e.data : x)) : [e.data, ...p])) } }, [])
  const run = (p: Promise<unknown>) => { p.then(() => setErr(null)).catch(setErr).finally(load) }
  if (!plugin.enabledGlobally) return null
  return (
    <Sec title={t('Missions')}>
      <ErrorBanner error={err} onRetry={load} />
      {rows && rows.length === 0 && <p className="hint">{t('No missions yet. A crew\'s lead starts one from the crew chat.')}</p>}
      {rows && <ul className="list">{sortMissions(rows).map((m) => <Mission key={m.id} m={m} run={run} />)}</ul>}
    </Sec>
  )
}
MissionsView.showWhenNotReady = true
export const appView = MissionsView
