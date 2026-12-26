import type { Meeting, MeetingNotesView } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { useApp } from '../../context'
import { botStyleOf } from '../../lib/botColor'
import { actionPrompt } from './lib/liveSay'
import { Button } from '../../ui'
import { t, localeTag } from '../../../../shared/i18n'
import { dayText } from '../../lib/timeFormat'

const empty = (v: MeetingNotesView) => !v.summary && !v.decisions.length && !v.actions.length && !v.questions.length

/** The end-of-meeting notes: summary, decisions, action items (hand one to the Bot), open questions, Save to Library. */
export function NotesView({ m, view, onBack }: { m: Meeting; view: MeetingNotesView; onBack(): void }) {
  const { agents, openBeside } = useApp()
  const bot = agents.find((a) => a.id === m.agentId)
  const name = bot?.name ?? 'your Bot'
  const [asked, setAsked] = useState<Set<number>>(new Set())
  const [saved, setSaved] = useState<{ fileId: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ask = async (i: number) => {
    setErr(null)
    try { await api.sendPrompt(m.agentId, actionPrompt(m.title, view.actions[i]!)); setAsked((s) => new Set(s).add(i)) } catch (e) { setErr(errText(e)) }
  }
  const save = async () => {
    setBusy(true); setErr(null)
    try { setSaved(await api.meetingBrief(m.id)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const openFile = (id: string, title: string) => openBeside({ type: 'file', id, title, kind: 'md' }, m.agentId)
  const when = dayText(m.startedAt, { weekday: 'long', month: 'long', day: 'numeric' })
  return (
    <div className="mt-page lm-notes-view bot-scope" style={botStyleOf(bot)}>
      <header className="lm-head">
        <BotCrewmate agent={bot ?? { id: m.agentId }} mood="celebrating" size={40} label={`${name}, done`} />
        <div className="lm-title"><h2 className="truncate">{t('{title} notes', { title: m.title })}</h2><span className="hint">{when}{m.endedAt ? ` · ${t('{n} min', { n: Math.max(1, Math.round((m.endedAt - m.startedAt) / 60_000)) })}` : ''}</span></div>
      </header>
      {err && <p className="error-text" role="alert">{err}</p>}
      {empty(view) && <p className="hint">{t('These notes have no summary sections. Open the notes file for the full text.')}</p>}
      {view.summary && <p className="lm-summary">{view.summary}</p>}
      <div className="lm-groups">
        {view.decisions.length > 0 && (
          <section aria-label={t('Decisions')}><h3 className="lm-h">{t('Decisions')}</h3>
            {view.decisions.map((d, i) => <div key={i} className="lm-item">{d}</div>)}
          </section>
        )}
        {view.actions.length > 0 && (
          <section aria-label={t('Action items')}><h3 className="lm-h">{t('Action items')}</h3>
            {view.actions.map((a, i) => (
              <div key={i} className="lm-item row">
                <span className="grow">{a.text}{a.done ? t(' (done)') : ''}<span className="hint"> {[a.owner, a.due].filter(Boolean).join(' · ')}</span></span>
                {!a.done && <Button disabled={asked.has(i)} onClick={() => void ask(i)} size="sm">{asked.has(i) ? `Asked ${name}` : `Ask ${name} to do this`}</Button>}
              </div>
            ))}
          </section>
        )}
      </div>
      {view.questions.length > 0 && (
        <section aria-label={t('Still open')}><h3 className="lm-h">{t('Still open')}</h3>
          {view.questions.map((q, i) => <div key={i} className="lm-item">{q}</div>)}
        </section>
      )}
      <footer className="mt-foot">
        {saved
          ? <Button onClick={() => openFile(saved.fileId, `${m.title} (brief).md`)} variant="primary">{t('Saved to Library: open')}</Button>
          : <Button disabled={busy || empty(view)} loading={busy} onClick={() => void save()} variant="primary">{t('Save to Library')}</Button>}
        <Button onClick={() => openFile(view.fileId, `${m.title}.md`)}>{t('Open full notes')}</Button>
        <Button onClick={onBack}>{t('Back to the transcript')}</Button>
      </footer>
    </div>
  )
}
