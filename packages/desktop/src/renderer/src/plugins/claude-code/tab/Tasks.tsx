import type { CodeTask } from '@boathouse/protocol'
import { useState } from 'react'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { visible } from './clean'
import { runningLabel, taskLive } from './claude'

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
        <ul className="ct-todos-list" aria-label="Background tasks">
          {live.map((t) => (
            <li key={t.id} className={taskLive(t.status) ? 'in_progress' : 'ct-task-done'} data-testid="ct-task">
              <span className="ct-todo-text">{visible(one(t.description))}</span>
              <span className="ct-task-st">{t.status.replace(/_/g, ' ')}</span>
              {taskLive(t.status) && onStop && <Button size="sm" variant="ghost" className="ct-task-stop" data-testid="ct-task-stop" aria-label={`Stop ${t.description}`} disabled={stopping === t.id} onClick={() => void stop(t.id)}>Stop</Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
