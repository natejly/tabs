import type { FC } from 'react'
import { useState } from 'react'
import { Button } from '../../ui'
import { Actions, ActionButton, Card, Chip, Done, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { STATUS } from './lib'

interface NeedData { title: string; text: string; kind: string; actions: { id: string; label: string; confirm?: boolean; note?: boolean }[] }

/** The chat card for `missions.need`: the open question and its buttons. Each runs the card's own action route. */
const NeedCard: FC<WidgetProps> = ({ data, state, note, act }) => {
  const d = data as NeedData
  const [asking, setAsking] = useState(false)
  const [text, setText] = useState('')
  if (state !== 'active') return <Card><Row><strong className="wg-title truncate">{d.title}</strong></Row><Done note={note} /></Card>
  return (
    <Card>
      <Row><strong className="wg-title truncate">{d.title}</strong><Chip tone="warn">{STATUS.needs_you.label}</Chip></Row>
      <Meta>{d.text}</Meta>
      {asking && <textarea className="input" rows={2} maxLength={1000} aria-label="What should change" value={text} onChange={(e) => setText(e.target.value)} />}
      <Actions>
        {d.actions.map((a, i) => a.note
          ? <Button key={a.id} type="button" size="sm" disabled={asking && !text.trim()} onClick={() => (asking ? void act(a.id, { note: text.trim() }) : setAsking(true))}>{asking ? 'Send' : a.label}</Button>
          : <ActionButton key={a.id} label={a.label} confirm={a.confirm} primary={i === 0} onClick={() => void act(a.id)} />)}
      </Actions>
    </Card>
  )
}
export const renderers: Record<string, FC<WidgetProps>> = { 'missions.need': NeedCard }
