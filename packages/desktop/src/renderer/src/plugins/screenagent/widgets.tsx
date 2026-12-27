import type { FC } from 'react'
import { Icon } from '../../components/icons'
import { ActionButton, Actions, Card, Chip, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { msg, t, tn } from '../../../../shared/i18n'
import type { ScreenAgentRun, ScreenAgentStep } from './api'

const WORDS: Record<ScreenAgentRun['status'], string> = {
  starting: msg('Starting'), running: msg('Working'), done: msg('Done'), asked: msg('Needs you'), stopped: msg('Stopped'), denied: msg('Denied'), blocked: msg('Paused: you have the screen'),
  off: msg('The computer is off'), limit: msg('Ran out of steps'), timeout: msg('Ran out of time'), stuck: msg('Got stuck'), error: msg('Failed'),
}
const tone = (s: ScreenAgentRun['status']): 'ok' | 'bad' | 'warn' | 'info' | undefined =>
  s === 'done' ? 'ok' : s === 'running' || s === 'starting' ? 'info' : s === 'error' || s === 'denied' ? 'bad' : 'warn'
const stepIcon = (s: ScreenAgentStep['status']): 'check' | 'x' | 'moreH' => (s === 'done' ? 'check' : s === 'failed' ? 'x' : 'moreH')

/** One screen agent run on a Bot computer: what was asked, where it stands, Stop, and the steps behind a click (each step is also a computer tool line in the chat). */
const Run: FC<WidgetProps> = ({ data, state, act }) => {
  const d = data as Partial<ScreenAgentRun>
  const status: ScreenAgentRun['status'] = d.status && d.status in WORDS ? d.status : 'error'
  const steps: ScreenAgentStep[] = Array.isArray(d.steps) ? d.steps : []
  const live = state === 'active' && status === 'running'
  const calls = Number(d.calls) || 0, max = Number(d.maxCalls) || 0
  return (
    <Card label={t('Screen agent run')}>
      <Row>
        <Chip tone={tone(status)}>{t(WORDS[status])}</Chip>
        <span className="truncate grow wg-name">{String(d.task ?? '')}</span>
        {live && <Actions><ActionButton label={t('Stop')} onClick={() => void act('stop')} /></Actions>}
      </Row>
      {max > 0 && calls > 0 && <Row><Meta>{t('{n} of {max} planning calls', { n: calls, max })}</Meta></Row>}
      {(d.summary || d.said) && !live && <Row><span className="wg-meta-line">{String(d.summary || d.said)}</span></Row>}
      {steps.length > 0 && (
        <details className="wg-srow">
          <summary><Icon name="moreH" size={13} /><span className="wg-srow-sum">{tn(steps.length, '{n} step', '{n} steps')}{live && steps.at(-1) ? ` · ${steps.at(-1)!.label}` : ''}</span></summary>
          <div className="wg-srow-body">
            {steps.map((s) => <Row key={s.id}><Icon name={stepIcon(s.status)} size={13} /><Meta>{s.label}{s.note ? ` (${s.note})` : ''}</Meta></Row>)}
          </div>
        </details>
      )}
    </Card>
  )
}
// The steps stay readable once the run is over.
;(Run as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true
;(Run as FC<WidgetProps> & { ownNote?: (state: string, data: unknown) => boolean }).ownNote = (_state, data) => (data as Partial<ScreenAgentRun> | null)?.status !== 'running' // the chip already says how it ended

export const renderers: Record<string, FC<WidgetProps>> = { 'screenagent.run': Run }
