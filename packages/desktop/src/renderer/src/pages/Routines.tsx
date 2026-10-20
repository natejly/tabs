import { RoutineList } from '../components/Lists'
import { useApp } from '../context'

export function Routines() {
  const { routines } = useApp()
  return (
    <div className="page">
      <h1>Routines</h1>
      <RoutineList routines={routines} showAgent />
    </div>
  )
}
