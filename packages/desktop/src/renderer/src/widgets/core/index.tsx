import type { FC } from 'react'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../kit'

const Head = ({ d: raw }: { d?: { title?: string; body?: string } | null }) => {
  const d = raw ?? {}
  return (
    <>
      <Row><strong className="wg-title">{String(d.title ?? '')}</strong></Row>
      {d.body ? <Row><Meta>{String(d.body)}</Meta></Row> : null}
    </>
  )
}

const Choice: FC<WidgetProps> = ({ data, state, act }) => (
  <Card>
    <Head d={data} />
    {state === 'active' && (
      <Actions>
        {(Array.isArray(data?.options) ? data.options : []).map((o: { id: string; label: string }) => (
          <ActionButton key={o.id} label={String(o.label)} onClick={() => void act('answer', { option: o.id })} />
        ))}
      </Actions>
    )}
  </Card>
)

const Confirm: FC<WidgetProps> = ({ data, state, act }) => (
  <Card>
    <Head d={data} />
    {state === 'active' && (
      <Actions>
        <ActionButton primary label={String(data?.label ?? 'Yes')} onClick={() => void act('confirm')} />
        <ActionButton label="Not now" onClick={() => void act('decline')} />
      </Actions>
    )}
  </Card>
)

export const renderers: Record<string, FC<WidgetProps>> = { 'core.choice': Choice, 'core.confirm': Confirm }
