// A long prompt from a Bot is one line until opened, as T3 Code shows an agent's. See THIRD_PARTY_NOTICES.md.
import { useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { Collapse } from '../../../components/entries/Collapse'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { firstLine, foldsPrompt } from './botFold'
import { visible } from './clean'
import { Clipped } from './Clipped'
import { FindTarget } from './FindTarget'
import './botPrompt.css'

/** `children`: the files sent with it, in view either way. */
export function BotPrompt({ seq, name, text, children }: { seq: number; name: string; text: string; children?: ReactNode }) {
  const found = useContext(FindTarget) === seq
  const [open, setOpen] = useState(false)
  const [whole, setWhole] = useState(false) // a match can sit past the part Clipped shows
  useLayoutEffect(() => { if (found) { setOpen(true); setWhole(true) } }, [found])
  const who = <><span className="badge" data-testid="sender-label">{t('Agent')}</span> <strong>{t('{v0} sent', { v0: name })}</strong></>
  if (!foldsPrompt(text)) return <div className="ct-botsent" data-seq={seq}><p>{who} <Clipped text={text} /></p>{children}</div>
  return (
    <div className="ct-botsent" data-seq={seq} data-testid="ct-botprompt">
      <Button variant="ghost" className="ct-botfold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {who}
        <span className="ct-botfold-line truncate">{open ? null : visible(firstLine(text))}</span>
        <span className={`tl-chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
      </Button>
      <Collapse open={open} lazy><div className="ct-botfold-body"><Clipped key={String(whole)} text={text} max={whole ? Infinity : undefined} /></div></Collapse>
      {children}
    </div>
  )
}
