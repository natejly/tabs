import type { RetrievalHit } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { useApp } from '../../context'
import { botStyleOf } from '../../lib/botColor'
import { Spinner, useNow, Button } from '../../ui'
import { useRecorder } from './hooks'
import { clock, LOST_AUDIO, MIC_ONLY_NOTE, writingLabel } from './lib/text'
import { EMPTY_SAY, editSay, KIND_COLOR, KIND_LABEL, liveMood, liveStatus, TAG_COLOR, togglePick, whenLabel } from './lib/liveSay'
import { recorder } from './lib/recorder'
import { Expanded, HintCard, Transcript } from './parts'
import { t } from '../../../../shared/i18n'

/** The live meeting screen: transcript, the Bot's suggestion cards with a "Say this" field, notes so far, and Pause / End. */
export function LiveMeeting() {
  const r = useRecorder()
  const { agents, openBeside } = useApp()
  const m = r.meeting!
  const bot = agents.find((a) => a.id === m.agentId)
  const name = bot?.name ?? 'Your Bot'
  const recording = r.phase === 'recording'
  const now = useNow(1000, recording)
  const [say, setSay] = useState(EMPTY_SAY)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const mood = liveMood({ phase: r.phase, paused: r.paused, busy: r.liveBusy || r.expanding })
  const flags = { phase: r.phase, paused: r.paused, busy: r.liveBusy }
  const copy = async () => {
    try { await navigator.clipboard.writeText(say.say) } catch { return }
    setSay((s) => ({ ...s, copied: true }))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSay((s) => ({ ...s, copied: false })), 1500)
  }
  const open = (h: RetrievalHit) => { if (h.fileId) openBeside({ type: 'file', id: h.fileId, title: h.title, kind: 'md' }, h.agentId ?? m.agentId) }
  const hints = r.hints.filter((h) => !gone.has(h.id))
  const elapsed = clock(now - r.localStart)
  return (
    <div className="mt-page lm bot-scope" style={botStyleOf(bot)}>
      <header className="lm-head">
        <BotCrewmate agent={bot ?? { id: m.agentId }} mood={mood} size={32} label={`${name}, ${mood}`} />
        <div className="lm-title">
          <h2 className="truncate">{m.title}</h2>
          <span className="hint" role="status">{liveStatus(name, flags, elapsed)}</span>
        </div>
        {recording && (
          <div className="lm-actions">
            <span className="mt-chip" data-paused={r.paused || undefined}><span className="mt-dot" aria-hidden="true" />{r.paused ? t('Paused') : `Live · ${r.hasThem ? 'Me + Them' : 'Me'}`}</span>
            {r.paused
              ? <Button onClick={() => recorder.resume()} size="sm">{t('Resume')}</Button>
              : <Button onClick={() => void recorder.pause()} size="sm">{t('Pause')}</Button>}
            <Button onClick={() => void recorder.stop()} variant="danger" size="sm">{t('End meeting')}</Button>
          </div>
        )}
      </header>
      {!r.hasThem && <p className="mt-note" role="note">{MIC_ONLY_NOTE}</p>}
      {r.lostAudio && <p className="mt-note warn" role="alert">{LOST_AUDIO}</p>}
      {r.error && <p className="error-text" role="alert">{errText(r.error)}</p>}
      {!recording ? (
        <div className="lm-wait"><Spinner label={t('Writing your notes')} /><span>{writingLabel(m.pending)}</span></div>
      ) : (
        <div className="lm-cols">
          <section className="lm-col" aria-label={t('Live transcript')}>
            <h3 className="lm-h">{t('Live transcript')}</h3>
            {r.prefs.liveAnswers && hints.length > 0 && (
              <div className="mt-hints">
                {hints.map((h) => <HintCard key={h.id} title={h.query} hits={h.hits.slice(0, 1)} open={open} onDismiss={() => setGone(new Set(gone).add(h.id))} />)}
              </div>
            )}
            <Transcript meetingId={m.id} segments={r.segments} speakers={r.speakers} onRenamed={() => void recorder.refreshSpeakers()} />
          </section>
          <section className="lm-col" aria-label={t('Live assist')}>
            <div className="lm-listen">
              <span className={`lm-halo${mood === 'listening' ? ' on' : ''}`}><i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" /><BotCrewmate agent={bot ?? { id: m.agentId }} mood={mood} size={56} label={`${name}, ${mood}`} /></span>
              <p className="hint">{t('{name} hears the room and suggests. It never speaks for you.', { name })}</p>
            </div>
            <h3 className="lm-h">{t('Suggestions')}</h3>
            {r.suggestions.length === 0 && <p className="hint">{r.paused ? t('Paused.') : t('Suggestions show up as the conversation moves.')}</p>}
            <ul className="lm-sugs">
              {r.suggestions.map((s) => {
                const on = say.picked === s.id
                return (
                  <li key={s.id} className="lm-sug-in">
                    <button type="button" className="lm-sug" aria-pressed={on} aria-label={`Use suggestion: ${s.text}`} onClick={() => setSay(togglePick(say, s))}>
                      <span className="lm-sug-top">
                        <span className="lm-tag" style={{ color: KIND_COLOR[s.kind] }}>{KIND_LABEL[s.kind]}</span>
                        <span className="hint lm-grow">{whenLabel(now, s.at)}</span>
                        <span className="hint">{on ? t('In Say this') : t('Use')}</span>
                      </span>
                      <span>{s.text}</span>
                      <span className="hint">{s.source}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="lm-say">
              <label htmlFor="lm-say" className="lm-h">{t('Say this')}</label>
              <textarea id="lm-say" rows={3} value={say.say} placeholder={t('Pick a suggestion and it lands here. Edit it, then say it your way.')} onChange={(e) => setSay(editSay(e.target.value))} />
              <div className="lm-btns">
                <Button disabled={!say.say.trim()} onClick={() => void copy()} variant="primary" size="sm">{say.copied ? t('Copied') : t('Copy')}</Button>
                <Button disabled={!say.say} onClick={() => setSay(EMPTY_SAY)} size="sm">{t('Clear')}</Button>
              </div>
            </div>
          </section>
          <section className="lm-col" aria-label={t('Notes so far')}>
            <h3 className="lm-h">{t('Notes so far')}</h3>
            {r.liveNotes.length === 0 && <p className="hint">{t('{name} keeps running notes here once there is something to note.', { name })}</p>}
            <ul className="lm-notes">
              {r.liveNotes.map((n, i) => <li key={`${n.tag}${i}${n.text}`}><span className="lm-tag" style={{ color: TAG_COLOR[n.tag] }}>{n.tag}</span><span>{n.text}</span></li>)}
            </ul>
            <label className="lm-h" htmlFor="lm-rough">{t('Your rough notes')}</label>
            <textarea id="lm-rough" className="mt-notes" value={r.notes} placeholder={t('Rough notes')} onChange={(e) => recorder.setNotes(e.target.value)} />
            <Expanded text={r.expanded} busy={r.expanding} />
            <p className="hint">{t('When you end the meeting, {name} turns these into notes with decisions and who owns what.', { name })}</p>
          </section>
        </div>
      )}
    </div>
  )
}
