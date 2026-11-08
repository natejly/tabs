import { AddRoutine } from '../../components/AddRoutine'
import { RoutineList } from '../../components/Lists'
import { RecoveryPanel } from '../../components/Recovery'
import { useApp } from '../../context'

export function Routines() {
  const { routines, tasks } = useApp()
  return (
    <div className="page" data-setting="routines.list">
      <div className="page-head">
        <div>
          <h1 className="page-title">Routines</h1>
        </div>
      </div>
      <RecoveryPanel setting="routines.recovery" />
      <AddRoutine setting="routines.add" />
      <RoutineList routines={routines} tasks={tasks} showAgent />
    </div>
  )
}
