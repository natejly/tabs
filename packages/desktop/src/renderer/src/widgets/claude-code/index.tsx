import type { CodeCardData } from '@grokbot/protocol'
import { useState, type FC } from 'react'
import { useApp } from '../../context'
import { codeApi } from '../../lib/code/api'
import { useLowMemoryConfirm } from '../../components/code/LowMemoryConfirm'
import { mergeBadge, stateLabel, usd } from '../../lib/code/text'
import { Actions, Card, Chip, Meta, Row, type WidgetProps } from '../kit'

const SHOWN = 5

const CodingCard: FC<WidgetProps> = ({ data, act }) => {
  const d = data as CodeCardData
  const { openBeside } = useApp()
  const [steering, setSteering] = useState(false)
  const [text, setText] = useState('')
  const { run, dialog } = useLowMemoryConfirm()
  const running = d.live && d.state !== 'queued'
  const cancellable = running || d.state === 'queued'
  const tone = d.state === 'failed' ? 'bad' : d.state === 'running' ? 'ok' : undefined
  const more = d.filesCount - Math.min(d.files.length, SHOWN)
  // The server refuses widget actions on a finished card, so Resume goes straight to the route.
  const resume = async () => {
    try { await run((c) => codeApi.resume(d.sessionId, undefined, c)) } catch { /* the session page shows the state */ }
    openBeside({ type: 'code', id: d.sessionId, title: d.title })
  }
  const send = async () => {
    const t = text.trim()
    if (t && (await act('steer', { text: t }))) { setText(''); setSteering(false) }
  }
  return (
    <Card>
      <Row><strong className="wg-title truncate">{d.title}</strong><Chip tone={tone}>{stateLabel(d)}</Chip></Row>
      <Row><Meta>{d.repo}{d.branch ? ` · ${d.branch}` : ''}</Meta></Row>
      {d.state === 'waiting' && <Row><Meta>Answer the card above or in Inbox</Meta></Row>}
      {d.step && d.state !== 'waiting' && <Row><Meta>{d.step}</Meta></Row>}
      {d.filesCount > 0 && <Row><Meta>{d.files.slice(0, SHOWN).join(', ')}{more > 0 ? ` +${more}` : ''}</Meta></Row>}
      <Row>
        <Meta>{usd(d.costUsd)} · {d.turns} {d.turns === 1 ? 'turn' : 'turns'}</Meta>
        {d.merge && <Chip tone={mergeBadge(d.merge.state) === 'bad' ? 'bad' : mergeBadge(d.merge.state) === 'ok' ? 'ok' : undefined}>Merge: {d.merge.state}</Chip>}
      </Row>
      {steering && (
        <Row>
          <input className="grow" autoFocus aria-label="Steer this session" placeholder="Tell it what to change" value={text} maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void send() } else if (e.key === 'Escape') setSteering(false) }} />
          <button type="button" className="btn sm primary" disabled={!text.trim()} onClick={() => void send()}>Send</button>
        </Row>
      )}
      <Actions>
        {running && !steering && <button type="button" className="btn sm" onClick={() => setSteering(true)}>Steer</button>}
        {cancellable && <button type="button" className="btn sm danger" onClick={() => void act('stop')}>Stop</button>}
        {!d.live && d.state !== 'queued' && <button type="button" className="btn sm" onClick={() => void resume()}>Resume</button>}
        <button type="button" className="btn sm" onClick={() => openBeside({ type: 'code', id: d.sessionId, title: d.title })}>Open</button>
      </Actions>
      {dialog}
    </Card>
  )
}
// Open and Resume stay usable on a finished card: WidgetFrame keeps this renderer enabled in every state.
;(CodingCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

export const renderers: Record<string, FC<WidgetProps>> = { 'claude-code.session': CodingCard }
