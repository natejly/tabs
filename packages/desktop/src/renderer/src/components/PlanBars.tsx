import type { PlanWindow } from '@boathouse/protocol'
import { barTone, clamp, resetText, shownPercent, windowTitle } from '../lib/planBars'
import { useAppOptional } from '../context'
import { t } from '../../../shared/i18n'

/** A window to draw. `note` is the status words ("Near limit") for a window whose number is unknown. */
export type BarWindow = PlanWindow & { note?: string }

/** One thin bar per window. Any plan plugin feeds it (the model picker's route meter, Settings cards, the coding Details panel).
 *  Compact (default) shows only windows with a number. `detailed` is the /usage layout: label and percent, the bar, "Resets ..." under it;
 *  a window without a number is an indeterminate bar with its status words, never an invented percent. */
export function PlanBars({ title, windows, detailed }: { title?: string; windows: readonly BarWindow[] | undefined; detailed?: boolean }) {
  const left = useAppOptional()?.settings.usageShows === 'remaining'
  const rows = (windows ?? []).filter((w) => detailed ? typeof w.percent === 'number' || !!w.note : typeof w.percent === 'number')
  if (!rows.length) return null
  return (
    <div className={`plan-bars${detailed ? ' detailed' : ''}`} role="group" aria-label={title ? `${title} usage` : t('Plan usage')} data-testid="plan-bars">
      {title && <div className="plan-bars-head">{t('{title} usage', { title })}</div>}
      {rows.map((w) => {
        const known = typeof w.percent === 'number'
        const p = known ? clamp(w.percent!) : 0
        const name = w.label ?? w.kind
        const aria = known ? windowTitle(w, Date.now(), left) : `${name}: ${w.note}`
        return (
          <div key={w.kind} className="plan-bar" title={aria} data-tone={known ? barTone(p) : 'unknown'} data-testid={`plan-bar-${w.kind}`}>
            <span className="plan-bar-label">{name}</span>
            <span className="plan-bar-track" role="progressbar" aria-label={aria} aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? shownPercent(p, left) : undefined}>{known && <span className="plan-bar-fill" style={{ width: `${left ? 100 - p : p}%` }} />}</span>
            <span className="plan-bar-pct">{known ? `${shownPercent(p, left)}%` : w.note}</span>
            {detailed && w.resetsAt ? <span className="plan-bar-reset">{resetText(w.resetsAt)}</span> : null}
          </div>
        )
      })}
    </div>
  )
}
