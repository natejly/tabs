import { api } from '../../api'
import { useLiveStatus } from '../../lib/useLiveStatus'
import { PlanBars } from '../../components/PlanBars'
import '../../components/planbars.css'
import { claudePlanWindows } from './state'

/** Claude plan usage bars for the model picker's Claude route. Fails soft: no status, no bars. */
export function PlanMeter() {
  const st = useLiveStatus(api.claudePlan, [])
  return <PlanBars title="Claude plan" windows={claudePlanWindows(st)} />
}
