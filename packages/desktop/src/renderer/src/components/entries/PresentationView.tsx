import type { Agent, Presentation } from '@boathouse/protocol'
import { useState } from 'react'
import { diffKind, iconFor, isBlockField, isDetailsField } from '../../lib/presentation'
import { Icon } from '../icons'
import { Avatar } from '../../ui'
import { t } from '../../../../shared/i18n'

const ITEM_LIMIT = 5
const LINE_LIMIT = 8

/** Open an http(s) link through the main process's safe-external path; with no bridge it stays plain text. */
function Link({ href, children }: { href?: string; children: string }) {
  if (!href || !/^https?:\/\//i.test(href) || typeof window === 'undefined' || !window.desktop?.openExternal) return <>{children}</>
  return <a className="pres-link" href={href} onClick={(e) => { e.preventDefault(); void window.desktop.openExternal(href).catch(() => {}) }}>{children}</a>
}

function Block({ label, value }: { label: string; value: string }) {
  const [all, setAll] = useState(false)
  const lines = value.split('\n')
  const long = lines.length > LINE_LIMIT
  const shown = all || !long ? lines : lines.slice(0, LINE_LIMIT)
  const change = /^change$/i.test(label)
  return (
    <div className="pres-field">
      <span className="pres-label">{label}</span>
      <pre className="pres-block">{shown.map((l, i) => <span key={i} className={change ? `pres-line ${diffKind(l)}` : 'pres-line'}>{l}{'\n'}</span>)}</pre>
      {long && <button type="button" className="pres-more" onClick={() => setAll(!all)}>{all ? t('Show less') : `Show ${lines.length - LINE_LIMIT} more lines`}</button>}
    </div>
  )
}

function Value({ label, value }: { label: string; value: string }) {
  const [all, setAll] = useState(false)
  const long = value.length > 160 || value.split('\n').length > 3
  return (
    <div className="pres-field">
      {label && <span className="pres-label">{label}</span>}
      <span className={`pres-value${long && !all ? ' clamp' : ''}`}>{value}</span>
      {long && <button type="button" className="pres-more" onClick={() => setAll(!all)}>{all ? t('Show less') : t('Show more')}</button>}
    </div>
  )
}

export const PresWarning = ({ text }: { text: string }) => <div className="pres-warning" role="note"><Icon name="info" size={14} /><span>{text}</span></div>

/** Plain-text rendering of a Presentation (React text only: never HTML or markdown). The title lives in the card head. `inDetails`: already behind the card's own Details, so its details fields are not folded a second time. */
export function PresentationView({ p, agents = [], inDetails }: { p: Presentation; agents?: Agent[]; inDetails?: boolean }) {
  const [allItems, setAllItems] = useState(false)
  const items = p.items ?? []
  const shown = allItems ? items : items.slice(0, ITEM_LIMIT)
  const fields = p.fields ?? []
  const main = fields.filter((f) => inDetails || !isDetailsField(f.label))
  const details = inDetails ? [] : fields.filter((f) => isDetailsField(f.label))
  return (
    <div className="pres">
      {p.summary && <div className="approval-sub pres-summary">{p.summary}</div>}
      {shown.length > 0 && (
        <ul className="pres-items">
          {shown.map((it, i) => (
            <li key={i} className="pres-item">
              <span className="pres-icon">{(() => { const bot = it.bot ? agents.find((a) => a.id === it.bot) : undefined; return bot ? <Avatar agent={bot} size={22} /> : <Icon name={iconFor(it.icon)} size={14} /> })()}</span>
              <span className="pres-text">
                <span className="pres-primary"><Link href={it.href}>{it.primary}</Link></span>
                {it.secondary && <span className="pres-secondary">{it.secondary}</span>}
              </span>
              {it.meta && <span className="pres-meta">{it.meta}</span>}
            </li>
          ))}
        </ul>
      )}
      {items.length > ITEM_LIMIT && <button type="button" className="pres-more" onClick={() => setAllItems(!allItems)}>{allItems ? t('Show fewer') : `Show all ${items.length}`}</button>}
      {main.map((f, i) => isBlockField(f.label) ? <Block key={i} label={f.label} value={f.value} /> : <Value key={i} label={isDetailsField(f.label) ? '' : f.label} value={f.value} />)}
      {details.length > 0 && (
        <details className="pres-details">
          <summary>{t('Details')}</summary>
          {details.map((f, i) => <Value key={i} label="" value={f.value} />)}
        </details>
      )}
      {p.warning && <PresWarning text={p.warning} />}
    </div>
  )
}

/** Raw tool detail: only in Dev mode, collapsed. */
export function TechnicalDetails({ detail }: { detail: string }) {
  return (
    <details className="pres-details pres-tech">
      <summary>{t('Technical details')}</summary>
      <pre className="approval-detail">{detail}</pre>
    </details>
  )
}
