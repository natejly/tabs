import { useEffect, useState } from 'react'
import { MoreSec } from '../pages/common'
import { PluginSettings } from './PluginSurfaces'
import { t } from '../../../shared/i18n'

/** Registry ids that live inside the collapsed section (search opens it before it scrolls to one). */
const INSIDE = /^models\.(coding-engine|coding-models|codex|cursor|acp-agents|engine-accounts|accounts\.)/
let reveal = false
export const revealCodingAgents = (id: string): void => { if (INSIDE.test(id)) { reveal = true; window.dispatchEvent(new Event('coding-agents-reveal')) } }

/** Models > Coding agents: the CLIs that run coding sessions, apart from the model sign-ins above. Collapsed until opened. */
export function CodingAgents() {
  const [open, setOpen] = useState(() => { const r = reveal; reveal = false; return r })
  useEffect(() => { // already mounted when search picks a row inside
    const on = () => { reveal = false; setOpen(true) }
    window.addEventListener('coding-agents-reveal', on)
    return () => window.removeEventListener('coding-agents-reveal', on)
  }, [])
  return (
    <MoreSec title={t('Coding agents')} open={open} onOpen={setOpen}>
      <p className="hint">{t('Command-line tools that run coding sessions for your Bots. Set up only the ones you use.')}</p>
      <div className="stack provider-routes"><PluginSettings place="coding-agents" /></div>
    </MoreSec>
  )
}
