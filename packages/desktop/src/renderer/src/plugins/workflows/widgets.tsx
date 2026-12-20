import type { FC } from 'react'
import { Button } from '../../ui'
import { FreeAnswer } from './FreeAnswer'
import { Actions, ActionButton, Card, Chip, Done, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { t } from '../../../../shared/i18n'

interface AskData { runId: string; name: string; title: string; text: string; options: string[] }

/** The chat card for `workflows.ask`: a workflow run's question to the owner. The Workflows page lists the same open questions under Needs you. */
const AskCard: FC<WidgetProps> = ({ data, state, note, act }) => {
  const d = data as AskData
  if (state !== 'active') return <Card><Row><strong className="wg-title truncate">{d.title}</strong></Row><Done note={note} /></Card>
  return (
    <Card>
      <Row><strong className="wg-title truncate">{d.title}</strong><Chip tone="warn">{t('Question')}</Chip></Row>
      <Meta>{d.text}</Meta>
      <Actions>
        {d.options.length === 0 && <FreeAnswer onSend={(choice) => void act('answer', { choice })} />}
        {d.options.map((o) => <Button key={o} type="button" size="sm" onClick={() => void act('answer', { choice: o })}>{o}</Button>)}
        <ActionButton label={t('Withdraw')} onClick={() => void act('withdraw')} />
      </Actions>
    </Card>
  )
}
export const renderers: Record<string, FC<WidgetProps>> = { 'workflows.ask': AskCard }
