import { useState, type FC } from 'react'
import { PhoneAccess } from '../../components/onboarding/PhoneAccess'
import { emit } from '../../lib/bus'
import { PLAIN, TAILSCALE_STEP } from '../../lib/plain'
import { useTweaker } from '../../lib/tweaker'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../kit'

const PROVIDERS = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'fireworks', label: 'Fireworks' },
] as const

const Setup: FC<WidgetProps> = (props) => {
  const tweaker = useTweaker()
  // One screen for everyday use. The step UI below, including Tailscale, stays for Tweaker mode.
  if (!tweaker) {
    if (props.state !== 'active') return null
    // Tailscale stays in SetupSteps for Tweaker mode. Everyday setup never shows that step.
    return (
      <Card>
        <Row><strong className="wg-title">{PLAIN.welcomeTitle}</strong></Row>
        <p className="wg-snippet">{PLAIN.welcomeBody}</p>
        <Actions>
          <ActionButton primary label={PLAIN.welcomeAction} onClick={() => void props.act('finish')} />
        </Actions>
      </Card>
    )
  }
  return <SetupSteps {...props} />
}

const SetupSteps: FC<WidgetProps> = ({ data, state, act }) => {
  const paused = data?.paused === true
  const check = data?.check === 'pass' || data?.check === 'fail' ? data.check : undefined
  const provider0 = PROVIDERS.some((p) => p.id === data?.provider) ? String(data.provider) : 'anthropic'
  const [provider, setProvider] = useState(provider0)
  const [key, setKey] = useState('')
  const live = state === 'active'
  const tasks: string[] = Array.isArray(data?.tasks) ? data.tasks.filter((t: unknown): t is string => typeof t === 'string') : []
  const templates: { id: string; label: string; description: string }[] = Array.isArray(data?.templates) ? data.templates : []
  const title = data?.step === TAILSCALE_STEP ? String(data.title ?? 'Other computers') : String(data?.title ?? 'Setup')
  return (
    <Card>
      <Row>
        <strong className="wg-title">{title}</strong>
        {data?.progress ? <><span className="spacer" /><Meta>{String(data.progress)}</Meta></> : null}
      </Row>
      {data?.step !== 'phone' && data?.body ? <p className="wg-snippet">{String(data.body)}</p> : null}
      {live && check && <div role="status">{check === 'pass' ? 'Passed' : 'Failed'}. {String(data?.detail ?? '')}</div>}
      {live && !paused && data?.step === 'model' && (
        <label className="wg-compose"><Meta>API key</Meta>
          <select aria-label="Provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <input className="input" type="password" aria-label="API key" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
      )}
      {live && !paused && data?.defaults && (
        <div>
          <div>Model: {String(data.defaults.model ?? '')}</div>
          <div>Autonomy: {String(data.defaults.autonomy ?? '')}</div>
          <div>Notifications: {String(data.defaults.notifications ?? '')}</div>
        </div>
      )}
      {live && paused && (
        <Actions>
          <ActionButton primary label="Resume" onClick={() => void act('resume')} />
        </Actions>
      )}
      {live && !paused && data?.step === 'phone' ? (
        <PhoneAccess kind="card" onSkip={() => void act('skip')} onNext={() => void act('continue')} />
      ) : live && !paused && (
        <Actions>
          {data?.connect === 'google' && <ActionButton label="Connect" onClick={() => emit('navigate', 'connect:google')} />}
          {check !== 'pass' && data?.step !== 'defaults' && data?.step !== 'templates' && data?.step !== 'tasks' && (
            <ActionButton primary label={check === 'fail' ? 'Retry' : 'Check'} onClick={() => void act('check')} />
          )}
          {data?.step === 'model' && <ActionButton label="Save key" disabled={key.trim().length < 8} onClick={() => void act('saveKey', { provider, key: key.trim() })} />}
          {check === 'pass' && <ActionButton primary label="Continue" onClick={() => void act('continue')} />}
          {data?.step === 'defaults' && <ActionButton primary label="Use these" onClick={() => void act('confirm')} />}
          {templates.map((t) => <ActionButton key={t.id} label={t.label} title={t.description} onClick={() => void act('pick', { id: t.id })} />)}
          {tasks.map((t) => <ActionButton key={t} label={t} onClick={() => { emit('prefill', t); void act('finish') }} />)}
          {data?.step === 'tasks' && <ActionButton primary label="Done" onClick={() => void act('finish')} />}
          <ActionButton label="Skip" onClick={() => void act('skip')} />
          <ActionButton label="Skip for now" onClick={() => void act('pause')} />
        </Actions>
      )}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'onboarding.setup': Setup }
