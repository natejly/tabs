import { useState } from 'react'
import { acceleratorFrom, prettyAccelerator } from '../lib/accelerator'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/** Click, press the keys; Esc puts back the default. The main process says if the shortcut is taken. */
export function ShortcutField({ id, value, onChange, defaultValue, ariaLabel = 'Quick entry shortcut' }: { id: string; value: string; onChange(s: string): void; defaultValue: string; ariaLabel?: string }) {
  const [rec, setRec] = useState(false)
  return (
    <Button id={id} type="button" data-records-keys={rec || undefined} aria-label={`${ariaLabel}, ${prettyAccelerator(value)}. Click to change.`} onClick={() => setRec(true)} onBlur={() => setRec(false)} onKeyDown={(e) => {
        if (!rec) return
        e.preventDefault(); e.stopPropagation()
        if (e.key === 'Escape') { setRec(false); return onChange(defaultValue) }
        const a = acceleratorFrom(e)
        if (a) { setRec(false); onChange(a) }
      }}>
      {rec ? t('Press the new shortcut (Esc resets)') : prettyAccelerator(value)}
    </Button>
  )
}

