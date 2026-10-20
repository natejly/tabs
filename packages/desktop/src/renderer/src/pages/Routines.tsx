import { RoutineList } from '../components/Lists'
import { useApp } from '../context'

export function Routines() {
  const { routines } = useApp()
  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h1 className="page-title">Routines</h1>
          <p className="page-desc">Recurring tasks your Bots run on a schedule. Ask a Bot in chat to set one up.</p>
        </div>
      </div>
      <RoutineList routines={routines} showAgent />
    </div>
  )
}
