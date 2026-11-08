import { AddRoutine } from '../../components/AddRoutine'
import { RoutineList } from '../../components/Lists'
import { RecoveryPanel } from '../../components/Recovery'
import { useApp } from '../../context'
import { Tag } from '../../pages/settingRow'

export function Routines() {
  const { routines, tasks } = useApp()
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Routines</h1>
        </div>
      </div>
      <Tag setting="routines.recovery"><RecoveryPanel /></Tag>
      <Tag setting="routines.add"><AddRoutine /></Tag>
      <Tag setting="routines.list"><RoutineList routines={routines} tasks={tasks} showAgent /></Tag>
    </div>
  )
}
