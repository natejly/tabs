import type { CodeGoal } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../../ui'
import { t, localeTag } from '../../../../../shared/i18n'
import { dayText } from '../../../lib/timeFormat'

const ago = (t: number): string => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60_000))
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : dayText(t)
}
const who = (g: CodeGoal): string => (g.by === 'agent' ? 'the agent' : g.by === 'phone' ? 'you, from your phone' : g.by === 'owner' ? 'you' : '')

/** Short status for a goal: the same words in the header and in Details. */
export const goalStatus = (g: CodeGoal): 'pending' | 'active' | 'met' | 'cleared' => (g.status === 'pending' ? 'pending' : g.status === 'met' ? 'met' : g.status === 'cleared' ? 'cleared' : 'active')

/** The Details panel's Goal section: the goal in full, how it stands, who set it and when, and a way to change or clear it (or to set one). */
export function GoalSection({ goal, last, busy, onSet }: { goal?: CodeGoal; last?: CodeGoal; busy: boolean; onSet(text: string | null): Promise<boolean> }) {
  const [edit, setEdit] = useState<string | null>(null) // null: not editing
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (edit !== null) ta.current?.focus() }, [edit === null]) // eslint-disable-line react-hooks/exhaustive-deps -- focus once when the box opens
  const save = async () => {
    const t = (edit ?? '').trim()
    if (!t) return
    if (await onSet(t)) setEdit(null)
  }
  const shown = goal ?? last
  const st = shown ? goalStatus(shown) : undefined
  const label = st === 'pending' ? 'Setting…' : st === 'active' ? 'Active' : st === 'met' ? 'Met' : st === 'cleared' ? 'Cleared' : ''
  const detail = !shown ? [] : [
    shown.native && st === 'active' ? (shown.iterations ? `checked ${shown.iterations}×` : 'the agent checks it') : !shown.native && st === 'active' ? 'sent with every message' : '',
    shown.native && shown.iterations && st !== 'active' ? `checked ${shown.iterations}×` : '',
    who(shown) ? `set by ${who(shown)} ${ago(shown.setAt)}` : `set ${ago(shown.setAt)}`,
    shown.endedAt ? `${st} ${ago(shown.endedAt)}` : '',
  ].filter(Boolean)
  return (
    <section className="dp-sec dp-goal" aria-labelledby="dp-h-goal" data-testid="dp-goal">
      {!shown && edit === null
        ? <div className="dp-head dp-goal-empty"><h3 id="dp-h-goal">{t('Goal')}</h3><span className="dp-goal-none" data-testid="dp-goal-none">{t('No goal')}</span><Button size="sm" variant="ghost" data-testid="dp-goal-set" disabled={busy} onClick={() => setEdit('')}>{t('Set goal')}</Button></div>
        : <div className="dp-head"><h3 id="dp-h-goal">{t('Goal')}</h3>{label && <span className="dp-goal-st" data-status={st} data-testid="dp-goal-status">{label}</span>}</div>}
      {edit !== null ? (
        <div className="dp-goal-edit">
          <textarea ref={ta} className="textarea" rows={3} maxLength={1000} aria-label={t('Goal text')} placeholder={t('What done looks like, like: all tests pass')} value={edit} onChange={(e) => setEdit(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save() } else if (e.key === 'Escape') { e.stopPropagation(); setEdit(null) } }} />
          <div className="dp-goal-btns">
            <Button size="sm" variant="primary" data-testid="dp-goal-save" disabled={busy || !edit.trim()} onClick={() => void save()}>{goal ? t('Update goal') : t('Set goal')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>{t('Cancel')}</Button>
          </div>
        </div>
      ) : (
        <>
          {shown && <p className="dp-goal-text" data-testid="dp-goal-text" data-ended={goal ? undefined : true}>{shown.text}</p>}
          {shown && <p className="dp-note dp-goal-meta" data-testid="dp-goal-meta">{detail.join(' · ')}</p>}
          {shown?.reason && shown.native && <p className="dp-note dp-goal-meta" data-testid="dp-goal-reason">{t('Last check: {reason}', { reason: shown.reason })}</p>}
          {goal ? (
            <div className="dp-goal-btns">
              <Button size="sm" variant="ghost" data-testid="dp-goal-edit" disabled={busy} onClick={() => setEdit(goal.text)}>{t('Edit')}</Button>
              <Button size="sm" variant="ghost" data-testid="dp-goal-clear" disabled={busy} onClick={() => void onSet(null)}>{t('Clear')}</Button>
            </div>
          ) : shown && <div className="dp-goal-btns"><Button size="sm" variant="ghost" data-testid="dp-goal-set" disabled={busy} onClick={() => setEdit('')}>{t('Set goal')}</Button></div>}
        </>
      )}
    </section>
  )
}
