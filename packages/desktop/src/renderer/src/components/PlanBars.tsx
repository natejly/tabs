import type { PlanWindow } from '@boathouse/protocol'
import { barTone, clamp, windowTitle } from '../lib/planBars'
import './planbars.css'

/** One thin bar per window that reports a percent. Any plan plugin feeds it (the model picker's route meter, Settings cards). */
export function PlanBars({ title, windows }: { title?: string; windows: readonly PlanWindow[] | undefined }) {
  const rows = (windows ?? []).filter((w) => typeof w.percent === 'number')
  if (!rows.length) return null
  return (
    <div className="plan-bars" role="group" aria-label={title ? `${title} usage` : 'Plan usage'} data-testid="plan-bars">
      {title && <div className="plan-bars-head">{title} usage</div>}
      {rows.map((w) => {
        const p = clamp(w.percent!)
        return (
          <div key={w.kind} className="plan-bar" title={windowTitle(w)} data-tone={barTone(p)}>
            <span className="plan-bar-label">{w.label ?? w.kind}</span>
            <span className="plan-bar-track" role="progressbar" aria-label={windowTitle(w)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)}><span className="plan-bar-fill" style={{ width: `${p}%` }} /></span>
            <span className="plan-bar-pct">{Math.round(p)}%</span>
          </div>
        )
      })}
    </div>
  )
}
