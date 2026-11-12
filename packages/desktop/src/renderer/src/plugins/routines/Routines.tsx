import { AddRoutine } from '../../components/AddRoutine'
import { RoutineList } from '../../components/Lists'
import { RecoveryPanel } from '../../components/Recovery'
import { useApp } from '../../context'
import { Sec } from '../../pages/common'

export function Routines() {
  const { routines, tasks } = useApp()
  return (
    <>
      <RecoveryPanel setting="routines.recovery" />
      <Sec title="Routines" setting="routines.list">
        <p className="hint">Things a Bot does on a schedule.</p>
        <AddRoutine setting="routines.add" />
        <RoutineList routines={routines} tasks={tasks} showAgent />
      </Sec>
    </>
  )
}
