import type { CodeCardData } from '@boathouse/protocol'
import { useEffect, useRef, useState, type FC } from 'react'
import { useApp } from '../../context'
import { formatElapsed } from '../../lib/elapsed'
import { Markdown } from '../../components/Markdown'
import { useNow, Button } from '../../ui'
import { Questions } from '../core/widgets'
import { ActionButton, Actions, Card, Chip, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { cardModel, type ActionId, type MenuId } from './cardModel'
import { usd } from './text'
import { t } from '../../../../shared/i18n'

const MESSAGE_CAP = 1500
 // the server sends the first 1,500 characters of the worker's message

/** The running line: the step (not the bare "Starting", the chip says that) and an elapsed clock once a second has passed. Nothing while there is nothing to say. */
const Status: FC<{ since: number; step?: string }> = ({ since, step }) => {
  const ms = Math.max(0, useNow(1000) - since)
  const what = step && step !== 'Starting' ? step : undefined
  const ticking = ms >= 1000
  return what || ticking ? <Row><Meta>{what}{what && ticking ? ' · ' : ''}{ticking && <span className="tnum">{formatElapsed(ms)}</span>}</Meta></Row> : null
}

/** One living card per coding task, for its CURRENT phase only (`cardModel` decides what shows). Log and Diff open on demand in the side viewer. */
const CodingCard: FC<WidgetProps> = ({ data, act }) => {
  const d = data as CodeCardData
  const { devMode, openBeside, openHref, selectedId } = useApp()
  const m = cardModel(d, { dev: devMode })
  const [text, setText] = useState('')
  const [full, setFull] = useState(false)
  const menuRef = useRef<HTMLDetailsElement>(null)
  useEffect(() => { // the overflow is a popover: a click anywhere else closes it
    const off = (e: PointerEvent) => { const el = menuRef.current; if (el?.open && !el.contains(e.target as Node)) el.open = false }
    document.addEventListener('pointerdown', off)
    return () => document.removeEventListener('pointerdown', off)
  }, [])
  const openLog = () => openBeside({ type: 'code', id: d.sessionId, title: d.title }, selectedId ?? undefined)
  const openDiff = () => openBeside({ type: 'code', id: `diff:${d.sessionId}`, title: `Diff · ${d.title}` }, selectedId ?? undefined)
  // approve/deny name the ask this card shows, so a late click never answers the next one
  const run: Record<ActionId, () => void> = {
    open: openLog, stop: () => void act('stop'), approve: () => void act('approve', { approvalId: d.waiting?.approvalId }), deny: () => void act('deny', { approvalId: d.waiting?.approvalId }), resume: () => void act('resume'),
    open_pr: () => { if (m.pr?.url) void window.desktop.openExternal(m.pr.url) }, open_diff: openDiff,
    // A question or a post-restart card is already in this chat: go to it. A terminal prompt has no card: the Log is where it is answered.
    answer: () => (d.waiting?.entryId && selectedId ? openHref(`chat/${selectedId}?entry=${d.waiting.entryId}`) : openLog()),
  }
  const menu = (id: MenuId) => { if (menuRef.current) menuRef.current.open = false; ({ diff: openDiff, log: openLog, refresh: () => void act('refresh'), discard: () => void act('discard') })[id]() }
  const steer = () => {
    const t = text.trim()
    if (t) void act('steer', { text: t }).then((ok) => { if (ok) setText('') })
  }
  return (
    <Card>
      <Row><strong className="wg-title truncate">{m.title}</strong><Chip tone={m.chip.tone}>{m.chip.label}</Chip></Row>
      <Row><Meta>{m.where}</Meta></Row>
      {m.editsLine && <Row><Meta>{m.editsLine}</Meta></Row>}
      {m.clock && <Status since={d.startedAt} step={m.step} />}
      {m.wait && <div className="cc-wait"><strong>{m.wait.title}</strong>{m.wait.detail && <span className="cc-detail">{m.wait.detail}</span>}{m.wait.note && <span className="cc-note" role="note">{m.wait.note}</span>}</div>}
      {m.error && <div className="cc-error" role="alert">{m.error}</div>}
      {m.facts && <div className="cc-facts"><span className="cc-label">{t('Measured')}</span> {m.facts}</div>}
      {m.pr && (
        <Row>
          <button type="button" className="cc-link" onClick={run.open_pr}>{t('PR #{number}', { number: m.pr.number })}</button>
          <Meta>{m.pr.state}{m.pr.draft ? t(' · draft') : ''}</Meta>
          {m.pr.checks !== 'none' && <Chip tone={m.pr.checks === 'passed' ? 'ok' : m.pr.checks === 'failed' ? 'bad' : 'warn'}>{m.pr.checks === 'unknown' ? t('checks not read') : `checks ${m.pr.checks}`}</Chip>}
        </Row>
      )}
      {m.prNote && <div className="cc-note">{m.prNote}</div>}
      {m.summary && (
        <div className="cc-summary">
          <span className="cc-label">{t('Worker\'s summary')}</span>
          {full ? <div className="cc-md"><Markdown text={d.message ?? ''} /></div> : <p className="cc-text">{m.summary.text}</p>}
          {(m.summary.more || full) && <button type="button" className="cc-link" aria-expanded={full} onClick={() => setFull(!full)}>{full ? t('Show less') : t('Show more')}</button>}
          {full && (d.message?.length ?? 0) >= MESSAGE_CAP && <span className="cc-note">{t('The rest is in the chat notice.')}</span>}
        </div>
      )}
      {m.doneLine && <Row><Meta>{m.doneLine}</Meta></Row>}
      {m.dev && <Row><Meta>{usd(m.dev.costUsd)} · {m.dev.turns} {m.dev.turns === 1 ? 'turn' : 'turns'}</Meta></Row>}
      {m.steer && (
        <input className="cc-steer" aria-label={t('Tell it something')} placeholder={t('Tell it something')} value={text} maxLength={4000}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); steer() } }} />
      )}
      {(m.actions.length > 0 || m.menu.length > 0) && (
        <Actions>
          {m.actions.map((a) => <Button key={a.id} type="button" onClick={run[a.id]} size="sm" variant={a.primary ? 'primary' : undefined}>{a.label}</Button>)}
          {m.menu.length > 0 && (
            <details className="cc-more" ref={menuRef}>
              <summary aria-label={t('More')}>⋯</summary>
              <div className="cc-menu g-surface">
                {m.menu.map((i) => (
                  <div key={i.id} className="cc-menu-row">
                    {i.id === 'discard' ? <ActionButton label={i.label} confirm onClick={() => menu(i.id)} /> : <Button type="button" onClick={() => menu(i.id)} variant="ghost" size="sm">{i.label}</Button>}
                    {i.note && <span className="cc-note">{i.note}</span>}
                  </div>
                ))}
              </div>
            </details>
          )}
        </Actions>
      )}
    </Card>
  )
}
;(CodingCard as FC<WidgetProps> & { alwaysEnabled?: boolean; ownFailure?: boolean }).alwaysEnabled = true // Open PR, Diff and Log still work once the card is done
;(CodingCard as FC<WidgetProps> & { ownFailure?: boolean }).ownFailure = true // the chip and the error line say it failed; the frame's red "Failed" bar would repeat it

interface AllowData { brief: { prompt: string; title?: string }; path: string; shown?: string; label: string; question: string; result?: { sessionId: string; repo: string; title: string }; declined?: true }

/** The Bot wants to work in a folder that is not approved yet: one plain question, and Allow adds the folder and starts the session. */
const AllowRepoCard: FC<WidgetProps> = ({ data, state, act }) => {
  const d = data as AllowData
  return (
    <Card>
      <Row><strong className="wg-title truncate">{d.question}</strong></Row>
      <Row><Meta><span className="truncate" title={d.path}>{d.shown ?? d.path}</span></Meta></Row>
      <Row><Meta>{t('Task: {v0}', { v0: d.brief.title || d.brief.prompt.split('\n')[0] })}</Meta></Row>
      {d.result && <Row><Meta>{t('Started in {repo}', { repo: d.result.repo })}</Meta></Row>}
      {d.declined && <Row><Meta>{t('Not now')}</Meta></Row>}
      {state === 'active' && (
        <Actions>
          <Button type="button" onClick={() => void act('allow')} variant="primary" size="sm">{t('Allow')}</Button>
          <Button type="button" onClick={() => void act('decline')} size="sm">{t('Not now')}</Button>
        </Actions>
      )}
    </Card>
  )
}
;(AllowRepoCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

interface ImportCardData { repoLabel: string; items: { engine: 'claude-code' | 'codex'; id: string; title: string; branch?: string; messages: number }[]; adopted: Record<string, string>; dismissed?: true }

/** The Bot offers the owner's earlier Claude Code / Codex sessions in a repo. The server wrote every line (cleaned); Import is the owner's click, and only what is listed here can be imported. */
const ImportCard: FC<WidgetProps> = ({ data, state, act }) => {
  const d = data as ImportCardData
  return (
    <Card>
      <Row><strong className="wg-title truncate">{t('Earlier sessions in {repoLabel}', { repoLabel: d.repoLabel })}</strong></Row>
      {d.items.map((x) => {
        const done = d.adopted[`${x.engine}:${x.id}`]
        return (
          <Row key={`${x.engine}:${x.id}`}>
            <span className="grow truncate" title={x.title}>{x.title}</span>
            <Meta>{t('{v0}{v1} · {messages} msgs', { v0: x.engine === 'codex' ? 'Codex' : 'Claude Code', v1: x.branch ? ` · ${x.branch}` : '', messages: x.messages })}</Meta>
            {done ? <Meta>{t('Imported')}</Meta> : state === 'active' && <Button type="button" size="sm" onClick={() => void act('adopt', { engine: x.engine, id: x.id })}>{t('Import')}</Button>}
          </Row>
        )
      })}
      {state === 'active' && <Actions><Button type="button" size="sm" onClick={() => void act('dismiss')}>{t('Not now')}</Button></Actions>}
    </Card>
  )
}
;(ImportCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

interface LinkMachineData { machineId: string; label: string; platform: string; reason: string; state: 'asked' | 'linking' | 'dismissed' }

/** A Bot asks the owner to link another computer. Link is the owner's click (the server refuses a Bot or a paired phone); it gives the same one-time yes as Settings > Serving. */
const LinkMachineCard: FC<WidgetProps> = ({ data, state, act }) => {
  const d = data as LinkMachineData
  const { navigate } = useApp()
  return (
    <Card>
      <Row><strong className="wg-title truncate">{t('Link {label}?', { label: d.label })}</strong>{d.platform && <Meta>{d.platform}</Meta>}</Row>
      <Row><Meta>{t('A Bot would like to run coding sessions on this computer. It cannot link it itself.{v0}', { v0: d.reason ? ` Why: ${d.reason}` : '' })}</Meta></Row>
      {state === 'active' && <Actions><Button type="button" size="sm" variant="primary" onClick={() => void act('link')}>{t('Link')}</Button><Button type="button" size="sm" onClick={() => navigate('settings:backends#coding.linked-servers')}>{t('Open Serving')}</Button><Button type="button" size="sm" variant="ghost" onClick={() => void act('dismiss')}>{t('Not now')}</Button></Actions>}
      {state !== 'active' && <Row><Meta>{d.state === 'linking' ? t('Linking in the background') : t('Not now')}</Meta></Row>}
    </Card>
  )
}
;(LinkMachineCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

export const renderers: Record<string, FC<WidgetProps>> = { 'claude-code.link-machine': LinkMachineCard, 'claude-code.import': ImportCard, 'claude-code.session': CodingCard, 'claude-code.allow_repo': AllowRepoCard, 'claude-code.questions': Questions } // a Claude Code question or post-restart approval: the core questions card
