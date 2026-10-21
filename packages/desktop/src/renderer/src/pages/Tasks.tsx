import { TaskList } from '../components/Lists'
import { useApp } from '../context'

export function Tasks() {
  const { tasks } = useApp()
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Tasks</h1>
        </div>
      </div>
      <TaskList tasks={tasks} showAgent />
    </div>
  )
}
