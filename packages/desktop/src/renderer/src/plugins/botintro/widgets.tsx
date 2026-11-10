import { useState, type FC } from 'react'
import { intervalLabel } from '../../lib/format'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../../widgets/kit'

/** The 'save' action input: the owner's edited values. */
export const saveInput = (role: string, tasks: string, scope: string) => ({ role: role.trim(), tasks, scope })

const Offer: FC<WidgetProps> = ({ data, state, act }) => (
  <Card>
    <Row><strong className="wg-title">{String(data?.title ?? '')}</strong></Row>
    {data?.body ? <Row><Meta>{String(data.body)}</Meta></Row> : null}
    {state === 'active' && (
      <Actions>
        <ActionButton primary label="Ask me" onClick={() => void act('start')} />
        <ActionButton label="No thanks" onClick={() => void act('dismiss')} />
      </Actions>
    )}
  </Card>
)

const Summary: FC<WidgetProps> = ({ data, state, act }) => {
  const [role, setRole] = useState(String(data?.role ?? ''))
  const [tasks, setTasks] = useState(String(data?.tasks ?? ''))
  const [scope, setScope] = useState(String(data?.scope ?? ''))
  const m = data?.checkInMinutes
  const edit = state === 'active'
  return (
    <Card>
      <Row><strong className="wg-title">Here's what I'll save to my profile</strong></Row>
      <label className="wg-compose"><Meta>Role</Meta>
        {edit ? <input className="input" maxLength={32} value={role} onChange={(e) => setRole(e.target.value)} /> : <span className="pre-wrap">{String(data?.role ?? '')}</span>}
      </label>
      <label className="wg-compose"><Meta>Tasks</Meta>
        {edit ? <textarea className="textarea" rows={3} maxLength={2000} value={tasks} onChange={(e) => setTasks(e.target.value)} /> : <span className="pre-wrap">{String(data?.tasks ?? '')}</span>}
      </label>
      <label className="wg-compose"><Meta>Scope</Meta>
        {edit ? <textarea className="textarea" rows={3} maxLength={2000} value={scope} onChange={(e) => setScope(e.target.value)} /> : <span className="pre-wrap">{String(data?.scope ?? '')}</span>}
      </label>
      {typeof m === 'number' && <Row><Meta>{m === 0 ? 'No scheduled check-ins' : intervalLabel(m)}</Meta></Row>}
      {edit && (
        <Actions>
          <ActionButton primary label="Save" disabled={!role.trim()} onClick={() => void act('save', saveInput(role, tasks, scope))} />
          <ActionButton label="Don't save" onClick={() => void act('dismiss')} />
        </Actions>
      )}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'botintro.offer': Offer, 'botintro.summary': Summary }
