import type { ClaudePlanStatus } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../../api'
import { PlanBars } from '../../components/PlanBars'
import '../../components/planbars.css'
import { claudePlanWindows } from './state'

/** Claude plan usage bars for the model picker's Claude route. Fails soft: no status, no bars. */
export function PlanMeter() {
  const [st, setSt] = useState<ClaudePlanStatus | null>(null)
  useEffect(() => { let live = true; api.claudePlan().then((s) => live && setSt(s)).catch(() => undefined); return () => { live = false } }, [])
  return <PlanBars title="Claude plan" windows={claudePlanWindows(st)} />
}
