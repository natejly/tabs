import type { CodeTask } from '@boathouse/protocol'
import { Fragment, useState } from 'react'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { visible } from './clean'
import { runningLabel, taskLive } from './claude'
import { t as tl } from '../../../../../shared/i18n'

/** Claude Code's background tasks and subagent runs, in the checklist's idiom: one line ("2 running") that opens into the list; a running one can be stopped. */
export function Tasks({ tasks, onStop, defaultOpen = false }: { tasks: CodeTask[]; onStop?(id: string): Promise<unknown> | void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const [stopping, setStopping] = useState<string | null>(null)
  const live = tasks.filter((t) => taskLive(t.status)) // finished ones leave the list: the turn's summary already counts them
  if (!live.length) return null
  const one = (d: string): string => { const l = d.split('\n')[0]!.trim(); return l.length > 100 ? `${l.slice(0, 99)}\u2026` : l } // a raw multi-line command is never the label
  const stop = async (id: string) => { setStopping(id); try { await onStop?.(id) } finally { setStopping(null) } }
  return (
    <div className="ct-todos ct-tasks" data-testid="ct-tasks">
      <Button variant="ghost" size="sm" className="ct-todos-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tnum">{runningLabel(live)}</span>
        <span className="truncate ct-todos-cur">{visible(one(live[0]!.description))}</span>
        <Icon name="chevron" size={12} />
      </Button>
      {open && (
        <ul className="ct-todos-list" aria-label={tl('Background tasks')}>
          {live.filter((t) => !(t.parentId && live.some((w) => w.id === t.parentId && w.workflow !== undefined))).map((t) => (
            <Fragment key={t.id}>
            <li className={taskLive(t.status) ? 'in_progress' : 'ct-task-done'} data-testid="ct-task">
              <span className="ct-todo-text">{t.workflow !== undefined ? `Workflow started: ${t.workflow || one(t.description)}` : visible(one(t.description))}</span>
              <span className="ct-task-st">{t.status.replace(/_/g, ' ')}</span>
              {taskLive(t.status) && onStop && <Button size="sm" variant="ghost" className="ct-task-stop" data-testid="ct-task-stop" aria-label={`Stop ${t.workflow !== undefined ? 'entire workflow' : t.description}`} disabled={stopping === t.id} onClick={() => void stop(t.id)}>{t.workflow !== undefined ? tl('Stop entire workflow') : tl('Stop')}</Button>}
            </li>
            {t.workflow !== undefined && live.filter((a) => a.parentId === t.id).map((a) => (
              <li key={a.id} className="in_progress ct-task-sub" data-testid="ct-task"><span className="ct-todo-text">{visible(one(a.description))}</span><span className="ct-task-st">{a.status.replace(/_/g, ' ')}</span></li>
            ))}
            </Fragment>
          ))}
        </ul>
      )}
    </div>
  )
}
