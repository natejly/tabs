import type { CodeTask } from '@boathouse/protocol'
import { useState } from 'react'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { visible } from './clean'
import { taskLive } from './claude'

/** Claude Code's background tasks and subagent runs, in the checklist's idiom: one line ("2 running") that opens into the list; a running one can be stopped. */
export function Tasks({ tasks, onStop, defaultOpen = false }: { tasks: CodeTask[]; onStop?(id: string): Promise<unknown> | void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const [stopping, setStopping] = useState<string | null>(null)
  if (!tasks.length) return null
  const live = tasks.filter((t) => taskLive(t.status))
  const stop = async (id: string) => { setStopping(id); try { await onStop?.(id) } finally { setStopping(null) } }
  return (
    <div className="ct-todos ct-tasks" data-testid="ct-tasks">
      <Button variant="ghost" size="sm" className="ct-todos-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tnum">{live.length ? `${live.length} running` : `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`}</span>
        <span className="truncate ct-todos-cur">{live[0] ? visible(live[0].description) : 'Background tasks'}</span>
        <Icon name="chevron" size={12} />
      </Button>
      {open && (
        <ul className="ct-todos-list" aria-label="Background tasks">
          {tasks.map((t) => (
            <li key={t.id} className={taskLive(t.status) ? 'in_progress' : 'ct-task-done'} data-testid="ct-task">
              <span className="ct-todo-text">{visible(t.description)}</span>
              <span className="ct-task-st">{t.status.replace(/_/g, ' ')}</span>
              {taskLive(t.status) && onStop && <Button size="sm" variant="ghost" className="ct-task-stop" data-testid="ct-task-stop" aria-label={`Stop ${t.description}`} disabled={stopping === t.id} onClick={() => void stop(t.id)}>Stop</Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
