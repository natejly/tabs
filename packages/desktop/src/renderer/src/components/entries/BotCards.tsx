import type { Agent, BotExchange, Entry, EntryBody } from '@tabs/protocol'
import { rich } from '../../lib/i18nRich'
import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { botToolKind, exchangeStatus, plain, isMuted, resolveTarget, toolTarget, type StatusView, type Target } from '../../lib/exchanges'
import { summarizeTools, type WithNested } from '../../lib/groupEntries'
import { useExchange } from '../../lib/useExchange'
import { Avatar, ContextMenu, Modal, Spinner, Button } from '../../ui'
import { Icon } from '../icons'
import { ToolGroup } from './ToolGroup'
import { t } from '../../../../shared/i18n'

type Tool = Extract<EntryBody, { kind: 'tool_call' }>
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const trunc = (s: string, n = 80) => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one }
const asAvatar = (t: Target | undefined, agents: Agent[]) => agents.find((a) => a.id === t?.id) ?? { id: t?.id, name: t?.name }

/** Everything a Bot-to-Bot card needs: who sent, who got it, the live exchange and its status. */
function useBotCard(entry: Entry, tool: Tool) {
  const { agents, crews } = useApp()
  const kind = botToolKind(tool.name, tool.input)!
  const ex = useExchange(entry.entryId)
  const sender = agents.find((a) => a.id === (entry.authorAgentId ?? entry.agentId))
  const target: Target | undefined = ex
    ? resolveTarget(ex.to, ex.toCrew ? [] : agents, ex.toCrew ? crews.crews : []) ?? toolTarget(tool.name, tool.input, agents, crews.crews)
    : toolTarget(tool.name, tool.input, agents, crews.crews)
  const targetAgent = target?.kind === 'bot' ? agents.find((a) => a.id === target.id) : undefined
  const status = exchangeStatus(ex, target && { name: target.name, status: targetAgent?.status }, { kind, status: tool.status })
  return { kind, ex, sender, target, targetAgent, status, agents }
}

function StatusChip({ s }: { s: StatusView }) {
  return (
    <span className={`badge botcard-status${s.tone === 'muted' ? '' : ` ${s.tone}`}`} role="status">
      {s.live && <span className="spinner sm" aria-hidden="true" />}
      {s.label}
    </span>
  )
}

/** The card's ⋯ menu: mute this pair, or keep the sender to itself (the switch in its settings). */
function CardMenu({ sender, target, ex }: { sender?: Agent; target?: Target; ex?: BotExchange }) {
  const { mutedPairs, setMutedPairs } = useApp()
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const from = ex?.from ?? sender?.id, to = ex?.to ?? target?.id
  if (!sender || !from || !to) return null
  const muted = isMuted(mutedPairs, from, to)
  const names = `${sender.name} → ${target?.name ?? 'Bot'}`
  const run = (p: Promise<unknown>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <>
      <Button ref={btn} type="button" aria-label={t('Bot message options')} aria-haspopup="menu" onClick={() => { const r = btn.current!.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }) }} variant="ghost" size="sm" className="icon">
        <Icon name="moreH" size={14} />
      </Button>
      {at && (
        <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={[
          { label: muted ? `Unmute ${names}` : `Mute ${names}`, icon: 'ban', onSelect: () => run(api.muteExchangePair(from, to, !muted).then((r) => setMutedPairs(r.muted))) },
          { label: sender.pauseBotMessages ? t('Let {name} message Bots and change shared memory', { name: sender.name }) : t('Stop {name} messaging Bots and changing shared memory', { name: sender.name }), icon: 'stop', onSelect: () => run(api.updateAgent(sender.id, { pauseBotMessages: !sender.pauseBotMessages })) },
        ]} />
      )}
      {err && <span className="error-text" role="alert">{err}</span>}
    </>
  )
}

function OpenChat({ target, slim, entryId }: { target?: Target; slim?: boolean; entryId?: string }) {
  const { select, setFocusEntry, openHref } = useApp()
  if (!target) return null
  return <Button type="button" onClick={() => { if (entryId && target.kind === 'bot') openHref(`chat/${target.id}?entry=${entryId}`); else select(target.id) }} variant="ghost" size="sm">{slim ? `Open in ${target.name}` : target.kind === 'crew' ? t('Open crew') : t('Open chat')}</Button>
}

/** "→ Planner messaged Budget": text, live status, the reply threaded under it. The main Bot's routing gets the slim one-liner. */
function MessageCard({ entry, tool }: { entry: Entry; tool: Tool }) {
  const { ex, sender, target, targetAgent, status, agents } = useBotCard(entry, tool)
  const [more, setMore] = useState(false)
  const i = (tool.input ?? {}) as Record<string, unknown>
  const text = ex?.text ?? str(i.text)
  const tname = target?.name ?? (str(i.to) || 'a Bot')
  if (sender?.isMain) {
    return (
      <>
      <div className="botcard slim" title={text}>
        <Avatar agent={asAvatar(target, agents)} size="sm" />
        <span className="botcard-title truncate">{rich('→ Asked <b>{name}</b>', { b: (c) => <strong>{c}</strong> }, { name: tname })}</span>
        <StatusChip s={status} />
        <span className="spacer" />
        <OpenChat target={target} slim entryId={ex?.toEntryId} />
        <CardMenu sender={sender} target={target} ex={ex} />
      </div>
      {ex?.replyText && ex.replyMode !== 'chat' && <div className="botcard-reply"><div className="grow pre-wrap">{plain(ex.replyText)}</div></div>}
      </>
    )
  }
  const long = text.length > 180 || text.split('\n').length > 3
  return (
    <div className="botcard g-card">
      <div className="botcard-head">
        <Avatar agent={sender ?? { name: 'Bot' }} size="sm" />
        <span className="botcard-title truncate">{rich('→ <b>{from}</b> messaged <b>{name}</b>', { b: (c) => <strong>{c}</strong> }, { from: sender?.name ?? t('A Bot'), name: tname })}</span>
        <span className="spacer" />
        <StatusChip s={status} />
        <CardMenu sender={sender} target={target} ex={ex} />
      </div>
      {text && <div className={`botcard-text pre-wrap${more ? '' : ' clamp'}`}>{plain(text)}</div>}
      {long && <button type="button" className="botcard-more" onClick={() => setMore((v) => !v)}>{more ? t('Show less') : t('Show more')}</button>}
      <div className="botcard-foot">
        {target && <Avatar agent={asAvatar(target, agents)} size="sm" />}
        <OpenChat target={target} />
        {(ex?.hop ?? 1) > 1 && <span className="hint">{t('hop {hop}', { hop: ex!.hop })}</span>}
      </div>
      {ex?.replyText && ex.replyMode !== 'chat' && (
        <div className="botcard-reply">
          {target && <Avatar agent={targetAgent ?? asAvatar(target, agents)} size="sm" />}
          <div className="grow pre-wrap">{plain(ex.replyText)}</div>
        </div>
      )}
    </div>
  )
}

/** Read-only view of the private side session of an ask_bot. */
function SessionModal({ exchangeId, name, onClose }: { exchangeId: string; name: string; onClose(): void }) {
  const [data, setData] = useState<{ role: string; text: string }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.exchangeSession(exchangeId).then((r) => setData(r.lines)).catch((e) => setErr(errText(e))) }, [exchangeId])
  const label = { user: 'Question', assistant: name, tool: 'Tool' } as Record<string, string>
  return (
    <Modal title={`Private session with ${name}`} onClose={onClose} size="lg">
      <p className="hint">{t('Read-only. This is what {name} saw and did while answering.', { name })}</p>
      {err ? <div className="error-text" role="alert">{err}</div> : !data ? <Spinner /> : data.length === 0 ? <p className="hint">{t('Nothing recorded.')}</p> : (
        <ol className="session-lines">
          {data.map((l, i) => (
            <li key={i} className={`session-line ${l.role}`}>
              <span className="session-role">{label[l.role] ?? l.role}</span>
              {l.role === 'tool' ? <pre>{plain(l.text)}</pre> : <div className="pre-wrap">{plain(l.text)}</div>}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  )
}

/** "Asked Budget": collapsible; question, answer, the target's own tool calls and its private session. */
function AskCard({ entry, tool, nested }: { entry: Entry; tool: Tool; nested: Entry[] }) {
  const { ex, target, status, agents } = useBotCard(entry, tool)
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState(false)
  const i = (tool.input ?? {}) as Record<string, unknown>
  const question = ex?.text || str(i.question) || str(i.prompt) || str(i.task) || str(i.title)
  const answer = ex?.replyText ?? (tool.status === 'done' ? tool.output : undefined)
  const tname = target?.name ?? (str(i.bot) || str(i.agent) || 'a Bot')
  return (
    <div className={`botcard ask g-card${open ? ' open' : ''}`}>
      <button type="button" className="botcard-head botcard-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
        <Avatar agent={asAvatar(target, agents)} size="sm" />
        <span className="botcard-title">{rich('Asked <b>{name}</b>', { b: (c) => <strong>{c}</strong> }, { name: tname })}</span>
        {!open && question && <span className="botcard-preview truncate">{trunc(question)}</span>}
        <span className="spacer" />
        <StatusChip s={status} />
      </button>
      {open && (
        <div className="botcard-body">
          {question && <><div className="tool-sect">{t('Question')}</div><div className="pre-wrap">{plain(question)}</div></>}
          {answer && <><div className="tool-sect">{t('Answer')}</div><div className="botcard-answer pre-wrap">{plain(answer)}</div></>}
          {nested.length > 0 && <><div className="tool-sect">{t('{tname}\'s steps', { tname })}</div><ToolGroup entries={nested} summary={summarizeTools(nested)} /></>}
          <div className="botcard-foot">
            <Button type="button" disabled={!ex} onClick={() => setSession(true)} size="sm">{t('View private session (read-only)')}</Button>
            <OpenChat target={target} />
          </div>
        </div>
      )}
      {session && ex && <SessionModal exchangeId={ex.id} name={tname} onClose={() => setSession(false)} />}
    </div>
  )
}

/** Entry for a message_bot / ask_bot tool call. */
export function BotToolCard({ entry }: { entry: WithNested }) {
  const tool = entry.body as Tool
  return botToolKind(tool.name, tool.input) === 'ask'
    ? <AskCard entry={entry} tool={tool} nested={entry.nested ?? []} />
    : <MessageCard entry={entry} tool={tool} />
}
