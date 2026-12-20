import type { AgentStatus, BotExchange } from '@boathouse/protocol'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { exchangeStatus, filterExchanges, mutedFor } from '../lib/exchanges'
import { formatRelative } from '../lib/format'
import { Avatar, EmptyState, useNow, Button, Select } from '../ui'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'

/**
 * Every Bot-to-Bot message, newest first, live. With `crewId`: only those involving the crew's members or addressed to the crew
 * (the crew view's Activity tab); without: all of them (the global Activity page).
 */
export function BotMessages({ crewId }: { crewId?: string }) {
  const { agents, crews, exchanges, mutedPairs, setMutedPairs, loadExchanges } = useApp()
  const [botId, setBotId] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const now = useNow(30_000)
  const crew = crewId ? crews.crews.find((c) => c.id === crewId) : undefined

  useEffect(() => { loadExchanges({ ...(crewId ? { crewId } : {}), limit: 200 }).catch((e) => setErr(errText(e))) }, [crewId, loadExchanges])

  const rows = useMemo(() => filterExchanges(Object.values(exchanges), { crew, botId: botId || undefined }), [exchanges, crew, botId])
  const bots = agents.filter((a) => a.kind === 'bot' && !a.archived && (!crew || crew.memberIds.includes(a.id)))
  const pairs = mutedFor(mutedPairs, crew)
  const who = (id: string) => agents.find((a) => a.id === id) ?? crews.crews.find((c) => c.id === id)
  const avatar = (id: string) => { const a = agents.find((x) => x.id === id); return a ? <Avatar agent={a} size="sm" /> : <Icon name="folder" size={16} /> }

  const unmute = (from: string, to: string) => { setErr(null); api.muteExchangePair(from, to, false).then((r) => setMutedPairs(r.muted)).catch((e) => setErr(errText(e))) }

  return (
    <div className="bm">
      <div className="bm-toolbar">
        <Select label={t('Bot')} className="inline" value={botId} onChange={setBotId} options={[{ value: '', label: t('All Bots') }, ...bots.map((a) => ({ value: a.id, label: a.name }))]} />
        <span className="hint">{t('{length} message{v1}', { length: rows.length, v1: rows.length === 1 ? '' : 's' })}</span>
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {pairs.length > 0 && (
        <details className="bm-muted">
          <summary>{t('Show muted pairs ({length})', { length: pairs.length })}</summary>
          <ul className="plain">
            {pairs.map((p) => (
              <li key={`${p.from}>${p.to}`} className="bm-muted-row">
                {avatar(p.from)}<span className="truncate">{who(p.from)?.name ?? t('Deleted Bot')}</span>
                <Icon name="chevron" size={11} />
                {avatar(p.to)}<span className="truncate">{who(p.to)?.name ?? t('Deleted Bot')}</span>
                <span className="spacer" />
                <Button type="button" onClick={() => unmute(p.from, p.to)} size="sm">{t('Unmute')}</Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {rows.length === 0 ? <EmptyState title={t('No Bot-to-Bot messages yet')} /> : (
        <ul className="bm-list plain">{rows.map((x) => <Row key={x.id} x={x} open={open === x.id} toggle={() => setOpen(open === x.id ? null : x.id)} now={now} avatar={avatar} who={who} />)}</ul>
      )}
    </div>
  )
}

function Row({ x, open, toggle, now, avatar, who }: {
  x: BotExchange; open: boolean; toggle(): void; now: number
  avatar(id: string): ReactNode; who(id: string): { name: string; status?: AgentStatus } | undefined
}) {
  const to = who(x.to)
  const s = exchangeStatus(x, to && { name: to.name, status: to.status })
  return (
    <li className={`bm-row${open ? ' open' : ''}`}>
      <button type="button" className="bm-main" aria-expanded={open} onClick={toggle}>
        <span className="bm-time hint tnum" title={new Date(x.at).toLocaleString()}>{formatRelative(x.at, now)}</span>
        <span className="bm-pair">{avatar(x.from)}<span className="truncate">{who(x.from)?.name ?? t('Deleted Bot')}</span><Icon name="chevron" size={11} />{avatar(x.to)}<span className="truncate">{to?.name ?? t('Deleted Bot')}</span></span>
        <span className={`bm-text${open ? '' : ' truncate'}`}>{x.text}</span>
        <span className="bm-meta">
          <span className="badge">{x.kind === 'ask' ? 'ask' : 'message'}</span>
          <span className="hint tnum">{t('hop {hop}', { hop: x.hop })}</span>
          <span className={`badge${s.tone === 'muted' ? '' : ` ${s.tone}`}`}>{s.label}</span>
        </span>
      </button>
      {open && (
        <div className="bm-detail">
          <div className="pre-wrap">{x.text}</div>
          {x.replyText && <div className="bm-reply"><span className="hint">{t('Reply')}</span><div className="pre-wrap">{x.replyText}</div></div>}
          {x.note && <div className="hint">{x.note}</div>}
        </div>
      )}
    </li>
  )
}
