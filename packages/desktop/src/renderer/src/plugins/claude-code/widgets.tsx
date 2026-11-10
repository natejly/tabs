import type { CodeCardData } from '@boathouse/protocol'
import type { FC } from 'react'
import { useApp } from '../../context'
import { openEventLine } from '../../lib/eventline'
import { stateLabel, usd } from './text'
import { Questions } from '../core/widgets'
import { Actions, Card, Chip, Meta, Row, type WidgetProps } from '../../widgets/kit'

const SHOWN = 5

/** Status, plus Open (the session page beside the chat) and Stop while it is live or queued. The frame disables the card while an action is in flight. */
const CodingCard: FC<WidgetProps> = ({ data, act }) => {
  const d = data as CodeCardData
  const { devMode, navigate, openBeside, tasks } = useApp()
  const open = () => openEventLine({ kind: 'code', id: d.sessionId }, navigate, undefined, (id) => openBeside({ type: 'code', id, title: d.title, kind: tasks.find((t) => t.id === id)?.handle?.startsWith('codex:') ? 'codex' : undefined }))
  const tone = d.state === 'failed' ? 'bad' : d.state === 'running' ? 'ok' : undefined
  const more = d.filesCount - Math.min(d.files.length, SHOWN)
  return (
    <Card>
      <Row><strong className="wg-title truncate">{d.title}</strong><Chip tone={tone}>{stateLabel(d)}</Chip></Row>
      <Row><Meta>{d.repo}{d.branch ? ` · ${d.branch}` : ''}</Meta></Row>
      {d.step && <Row><Meta>{d.step}</Meta></Row>}
      {d.filesCount > 0 && <Row><Meta>{d.files.slice(0, SHOWN).join(', ')}{more > 0 ? ` +${more}` : ''}</Meta></Row>}
      {devMode && <Row><Meta>{usd(d.costUsd)} · {d.turns} {d.turns === 1 ? 'turn' : 'turns'}</Meta></Row>}
      <Actions>
        {(d.live || d.state === 'queued') && <button type="button" className="btn sm" onClick={() => void act('stop')}>Stop</button>}
        <button type="button" className="btn sm primary" onClick={open}>Open</button>
      </Actions>
    </Card>
  )
}
;(CodingCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true // Open still works once the card is done

interface PickData { brief: { prompt: string; title?: string }; asked?: string; choices: { path: string; label: string; configured: boolean }[]; result?: { sessionId: string; repo: string; title: string } }

/** The agent asked for a session without a known repo: the owner's click picks the folder and starts it. */
const PickRepoCard: FC<WidgetProps> = ({ data, state, act }) => {
  const d = data as PickData
  const open = state === 'active'
  const choose = async () => { const p = await window.desktop.pickFolder().catch(() => null); if (p) void act('pick', { path: p }) }
  return (
    <Card>
      <Row><strong className="wg-title truncate">Choose repo</strong>{d.result && <Chip tone="ok">Started</Chip>}</Row>
      <Row><Meta>{d.brief.title || d.brief.prompt.split('\n')[0]}</Meta></Row>
      {d.result && <Row><Meta>Started in {d.result.repo}</Meta></Row>}
      {open && (
        <Actions>
          {d.choices.map((c) => <button key={c.path} type="button" className="btn sm" title={c.path} onClick={() => void act('pick', { path: c.path })}>{c.label}</button>)}
          <button type="button" className="btn sm primary" onClick={() => void choose()}>Choose folder…</button>
        </Actions>
      )}
    </Card>
  )
}
;(PickRepoCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

export const renderers: Record<string, FC<WidgetProps>> = { 'claude-code.session': CodingCard, 'claude-code.pick_repo': PickRepoCard, 'claude-code.questions': Questions } // a Claude Code question or post-restart approval: the core questions card
