import { settingsEntry } from '@boathouse/protocol'
import { useId, type ReactNode } from 'react'

/** One settings row: label and at most one sentence on the left, control on the right. */
export function SettingRow({ label, desc, block, setting, children }: {
  label: string
  /** Registry id (packages/protocol/src/settings-registry.ts): marks the row for search, deep links and the one-home test. */
  setting?: string
  desc?: string
  /** Control needs the full width (theme swatches). */
  block?: boolean
  children?: ReactNode | ((id: string) => ReactNode)
}) {
  const id = useId()
  const fn = typeof children === 'function'
  return (
    <div className={block ? 'set-row block' : 'set-row'} data-setting={setting}>
      <div className="set-row-copy">
        {fn ? <label className="set-row-label" htmlFor={id}>{label}</label> : <span className="set-row-label">{label}</span>}
        {desc ? <span className="set-row-desc">{desc}</span> : null}
      </div>
      {children != null && <div className="set-row-control">{fn ? children(id) : children}</div>}
    </div>
  )
}

/** Wraps a block (list, card, section) as one registry row without changing layout. */
export function Tag({ setting, children }: { setting: string; children: ReactNode }) {
  return <div data-setting={setting} style={{ display: 'contents' }}>{children}</div>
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
