import { api } from '../../api'
import { useLiveStatus } from '../../lib/useLiveStatus'
import { PlanBars } from '../../components/PlanBars'
import '../../components/planbars.css'
import { claudePlanWindows } from './state'
import { t } from '../../../../shared/i18n'

/** Claude plan usage bars for the model picker's Claude route. Fails soft: no status, no bars. */
export function PlanMeter() {
  const st = useLiveStatus(api.claudePlan, [])
  return <PlanBars title={t('Claude plan')} windows={claudePlanWindows(st)} />
}
