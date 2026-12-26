import { createContext, useContext, useState } from 'react'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import type { SideBrief } from './sideStart'

export const SideBriefCtx = createContext<SideBrief | undefined>(undefined)

/** One line above a side chat's first question; opened, it shows the briefing the agent was started with. */
export function SideBriefLine({ seq }: { seq: number }) {
  const brief = useContext(SideBriefCtx)
  const [open, setOpen] = useState(false)
  if (brief?.seq !== seq) return null
  return (
    <div className="ct-side-start" data-testid="ct-side-start">
      <Button variant="ghost" size="sm" className="ct-side-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{t('Started from {title}', { title: brief.title })}</Button>
      {open && <p className="ct-line ct-side-brief" data-testid="ct-side-brief">{brief.text}</p>}
    </div>
  )
}
