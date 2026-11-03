import { AddRoutine } from '../../components/AddRoutine'
import { RoutineList } from '../../components/Lists'
import { RecoveryPanel } from '../../components/Recovery'
import { useApp } from '../../context'

export function Routines() {
  const { routines, tasks } = useApp()
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Routines</h1>
        </div>
      </div>
      <RecoveryPanel />
      <AddRoutine />
      <RoutineList routines={routines} tasks={tasks} showAgent />
    </div>
  )
}
