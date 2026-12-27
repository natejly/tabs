import { DEFAULT_SETTINGS, defaultsDiff, resetPatch, settingsEntry } from '@boathouse/protocol'
import { useId, type ReactNode } from 'react'
import { notifyError, useAppOptional } from '../context'
import { Icon } from '../components/icons'
import { Tip } from '../ui'
import { isManaged, useManaged } from '../lib/managed'
import { t } from '../../../shared/i18n'
import { forPlatform } from '../../../shared/platformWords'

/** One settings row: label and at most one sentence on the left, control on the right. */
export function SettingRow({ label, desc, block, setting, defaults = DEFAULT_SETTINGS, children }: {
  label: string
  /** Registry id (packages/protocol/src/settings-registry.ts): marks the row for search, deep links and the one-home test. */
  setting?: string
  /** What "Reset to default" compares with and goes back to, when it is not the shipped default. */
  defaults?: unknown
  desc?: string
  /** Control needs the full width (theme swatches). */
  block?: boolean
  children?: ReactNode | ((id: string) => ReactNode)
}) {
  const id = useId()
  label = forPlatform(label)
  if (desc) desc = forPlatform(desc)
  const app = useAppOptional()
  const entry = setting ? settingsEntry(setting) : undefined
  // Reset to default: only while the value differs, and only for a row with a settings key and a known default (defaultsDiff decides).
  const changed = !!app && !!entry && defaultsDiff(app.settings, defaults, { entries: [entry] }).length > 0
  const reset = () => app!.patchSettings(resetPatch([entry!], app!.settings, defaults) as never).catch(notifyError)
  const descId = `${id}-desc`
  const fn = typeof children === 'function'
  const locked = isManaged(useManaged(), entry?.key) // an organization's profile fixes it: read-only, with a lock
  return (
    <div className={block ? 'set-row block' : 'set-row'} data-setting={setting}>
      <div className="set-row-copy">
        <span className="set-row-title">
          {fn ? <label className="set-row-label" htmlFor={id}>{label}</label> : <span className="set-row-label">{label}</span>}
          {locked && <Tip label={t('Managed by your organization')}><span className="set-lock" role="img" aria-label={t('Managed by your organization')}><Icon name="lock" size={12} /></span></Tip>}
          {changed && !locked && <Tip label={t('Reset to default')}><button type="button" className="set-reset" aria-label={`Reset ${label} to default`} onClick={() => void reset()}><Icon name="undo" size={12} /></button></Tip>}
        </span>
        {desc ? <span className="set-row-desc" id={descId}>{desc}</span> : null}
      </div>
      {children != null && <div className="set-row-control" {...(desc ? { role: 'group', 'aria-describedby': descId } : {})} {...(locked ? ({ inert: '', 'aria-disabled': true, 'data-managed': '' } as object) : {})}>{fn ? children(id) : children}</div>}
    </div>
  )
}

/** Whether a registry row shows: dev-tier rows wait for Dev mode. A row with no registry entry never shows. */
export function rowShown(id: string, dev: boolean): boolean {
  const e = settingsEntry(id)
  return !!e && (e.tier !== 'dev' || dev)
}

/** One sentence, or empty. A trailing period does not count as a second sentence. */
export function sentenceCount(s: string): number {
  return s.split(/[.!?]+/).map((p) => p.trim()).filter(Boolean).length
}
