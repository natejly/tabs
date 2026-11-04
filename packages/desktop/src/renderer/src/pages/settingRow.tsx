import { useId, type ReactNode } from 'react'

/** One settings row: label and at most one sentence on the left, control on the right. */
export function SettingRow({ label, desc, block, children }: {
  label: string
  desc?: string
  /** Control needs the full width (theme swatches). */
  block?: boolean
  children?: ReactNode | ((id: string) => ReactNode)
}) {
  const id = useId()
  const fn = typeof children === 'function'
  return (
    <div className={block ? 'set-row block' : 'set-row'}>
      <div className="set-row-copy">
        {fn ? <label className="set-row-label" htmlFor={id}>{label}</label> : <span className="set-row-label">{label}</span>}
        {desc ? <span className="set-row-desc">{desc}</span> : null}
      </div>
      {children != null && <div className="set-row-control">{fn ? children(id) : children}</div>}
    </div>
  )
}

/** Rows that stay hidden until Dev mode is on. */
export const DEV_ONLY_ROWS = ['dictation', 'whisper', 'ptt', 'wake-engine', 'spoken-engine', 'pause', 'quick-model', 'replay'] as const

/** Everyday rows. `web-pages` is retired and never shown. */
export const EVERYDAY_ROWS = [
  'model', 'autonomy', 'prompt-size', 'notifications', 'long-replies', 'quick-checks',
  'morning', 'timezone', 'webhooks', 'dev-mode',
  'shortcut', 'voice', 'speed', 'hands-free', 'wake', 'mic', 'spoken-model',
  'coding', 'notch', 'dictate', 'effort', 'reviewer',
] as const

export function rowShown(id: string, dev: boolean): boolean {
  if (id === 'web-pages') return false
  if ((DEV_ONLY_ROWS as readonly string[]).includes(id)) return dev
  return (EVERYDAY_ROWS as readonly string[]).includes(id)
}

/** One sentence, or empty. A trailing period does not count as a second sentence. */
export function sentenceCount(s: string): number {
  return s.split(/[.!?]+/).map((p) => p.trim()).filter(Boolean).length
}
