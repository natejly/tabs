import type { CSSProperties } from 'react'
import { cx } from './util'

/**
 * The one progress bar (NM-015): a 6 px capsule, accent fill (grey when the window is inactive), `--fill-2` track.
 * Pass `value` for a determinate bar; leave it out for the indeterminate barber-pole.
 * @example
 * <Progress label="Uploading" value={0.4} />
 * <Progress label="Working" />
 */
export function Progress({ value, max = 1, label, tone, className }: { value?: number | undefined; max?: number; label: string; tone?: 'ok' | 'warn' | 'bad'; className?: string }) {
  const known = value !== undefined && Number.isFinite(value)
  const p = known ? Math.min(1, Math.max(0, value / (max || 1))) : 0
  return (
    <div className={cx('ui-progress', !known && 'indeterminate', tone, className)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} {...(known ? { 'aria-valuenow': value } : {})}>
      <span className="ui-progress-fill" style={known ? ({ '--p': p } as CSSProperties) : undefined} />
    </div>
  )
}
