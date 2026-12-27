import type { Routine } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { nextText, routineSubtitle } from '../../lib/routines'
import { plainRoutineText } from '../../lib/routineText'
import { Button, Dialog, Skeleton, useNow } from '../../ui'
import { runLine, runWord, type RoutineRun } from './runs'
import { useRunningRoutines } from './runNow'
import { usedLine, type RoutineUsed } from './used'
import { t } from '../../../../shared/i18n'

/** A routine's own small view: when it runs, how the last runs went, and the actions. Not the Edit Bot modal. */
export function RoutineDetail({ routine: r, onClose, onRun, onToggle, onEdit, onDelete }: {
  routine: Routine
  onClose: () => void
  onRun: () => void
  onToggle: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { openHref } = useApp()
  const now = useNow(30_000)
  const running = useRunningRoutines().has(r.id)
  const [runs, setRuns] = useState<RoutineRun[] | null>(null)
  const [used, setUsed] = useState<RoutineUsed | null>(null)
  const load = useCallback(() => {
    api.routineRuns(r.id).then(setRuns).catch(() => setRuns((x) => x ?? []))
    api.routineUsed(r.id).then(setUsed).catch(() => setUsed(null)) // an older server has no usage route
  }, [r.id])
  useEffect(() => { load() }, [load, running, r.lastRunAt]) // a finished run changes lastRunAt and the running flag
  const body = r.reminder ?? r.prompt
  const sched = routineSubtitle({ ...r, state: 'active', needs: undefined })
  return (
    <Dialog
      title={r.name} size="sm" onClose={onClose}
      footer={<>
        <Button onClick={() => { onClose(); onDelete() }} variant="danger">{t('Delete')}</Button>
        <span className="grow" />
        {r.state !== 'done' && <Button onClick={() => { onClose(); onEdit() }}>{t('Edit')}</Button>}
        {r.state !== 'done' && <Button data-autofocus={running || undefined} onClick={onToggle}>{r.state === 'active' ? t('Pause') : t('Resume')}</Button>}
        <Button variant="primary" data-autofocus={!running || undefined} loading={running} disabled={running} onClick={onRun}>{t('Run now')}</Button>
      </>}
    >
      <div className="stack gap-4">
        <dl className="routine-facts">
          <dt>{t('Schedule')}</dt><dd>{sched}</dd>
          <dt>{t('Next run')}</dt><dd>{nextText(r, now)}</dd>
          {r.code && <><dt>{t('Runs in')}</dt><dd>{[r.code.engine, r.code.model, { new: 'a new session each run', continue: 'one session', fresh: 'one session, fresh each run' }[r.code.destination], r.code.destination === 'new' ? (r.code.settle ? 'quiet runs are discarded' : '') : r.code.send === 'steer' ? 'steers a running turn, or starts one' : 'queues behind a running turn'].filter(Boolean).join(' · ')}</dd></>}
          {r.gate && <><dt>{t('Gate script')}</dt><dd><code>{r.gate}</code></dd></>}
          <dt>{r.reminder ? t('Reminder') : t('Prompt')}</dt><dd>{plainRoutineText(body)}</dd>
        </dl>
        {used?.month?.length ? (
          <section aria-label={t('Usage')}>
            <h3 className="pane-title">{t('Usage')}</h3>
            <dl className="routine-facts">
              <dt>{t('Last run')}</dt><dd>{usedLine(used.last)}</dd>
              <dt>{t('Last 30 days')}</dt><dd>{usedLine(used.month)}</dd>
            </dl>
          </section>
        ) : null}
        <section aria-label={t('Last runs')}>
          <h3 className="pane-title">{t('Last runs')}</h3>
          {runs === null ? <Skeleton lines={2} /> : runs.length === 0 ? <p className="hint">{t('No runs yet.')}</p> : (
            <ul className="routine-runs">
              {runs.slice(0, 10).map((x) => (
                <li key={x.id} data-status={x.status}>
                  <span className="row gap"><span className="grow">{runLine(x, now)}</span>
                    {x.entryId && <Button size="sm" variant="ghost" aria-label={`Open ${runWord(x)} run in chat`} onClick={() => { onClose(); openHref(`chat/${r.agentId}?entry=${x.entryId}`) }}>{t('Open')}</Button>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  )
}
