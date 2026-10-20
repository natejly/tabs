import { TaskList } from '../components/Lists'
import { useApp } from '../context'

export function Tasks() {
  const { tasks } = useApp()
  const running = tasks.filter((t) => t.status === 'running').length
  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h1 className="page-title">Tasks</h1>
          <p className="page-desc">Background work your Bots are doing{running ? ` — ${running} running now` : ''}.</p>
        </div>
      </div>
      <TaskList tasks={tasks} showAgent />
    </div>
  )
}
