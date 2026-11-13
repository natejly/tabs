import type { FC } from 'react'
import { useApp } from '../../context'
import { botStyleOf } from '../../lib/botColor'
import { Actions, Card, Row, type WidgetProps } from '../../widgets/kit'

interface Option { id: string; label: string; sub?: string }

/** The lead's "who should take this?" card. Option ids are Bot ids, or 'everyone' / 'never'; Bot buttons wear the Bot's colour. */
const Clarify: FC<WidgetProps> = ({ data, state, act }) => {
  const { agents } = useApp()
  const options: Option[] = Array.isArray(data?.options) ? data.options : []
  return (
    <Card>
      <Row><strong className="wg-title">{String(data?.title ?? '')}</strong></Row>
      {data?.body ? <Row><div className="clarify-body">{String(data.body)}</div></Row> : null}
      {state === 'active' && (
        <Actions>
          {options.map((o) => {
            const bot = agents.find((a) => a.id === o.id)
            return (
              <button key={o.id} type="button" className={`btn sm clarify-opt${bot ? ' bot-scope bot' : ''}`} style={bot ? (botStyleOf(bot) as React.CSSProperties) : undefined} onClick={() => void act('pick', { option: o.id })}>
                <span>{o.label}</span>{o.sub && <span className="clarify-sub">{o.sub}</span>}
              </button>
            )
          })}
        </Actions>
      )}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'crew.clarify': Clarify }
