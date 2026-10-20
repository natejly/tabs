import { TaskList } from '../components/Lists'
import { useApp } from '../context'

export function Tasks() {
  const { tasks } = useApp()
  return (
    <div className="page">
      <h1>Tasks</h1>
      <TaskList tasks={tasks} showAgent />
    </div>
  )
}
