import type { FC } from 'react'
import { useState } from 'react'
import { Button } from '../../ui'
import { Actions, ActionButton, Card, Chip, Done, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { STATUS } from './lib'
import { t, localeTag } from '../../../../shared/i18n'
import { clock } from '../../lib/timeFormat'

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
      {asking && <textarea className="input" rows={2} maxLength={1000} aria-label={t('What should change')} value={text} onChange={(e) => setText(e.target.value)} />}
      <Actions>
        {d.actions.map((a, i) => a.note
          ? <Button key={a.id} type="button" size="sm" disabled={asking && !text.trim()} onClick={() => (asking ? void act(a.id, { note: text.trim() }) : setAsking(true))}>{asking ? t('Send') : a.label}</Button>
          : <ActionButton key={a.id} label={a.label} confirm={a.confirm} primary={i === 0} onClick={() => void act(a.id)} />)}
      </Actions>
    </Card>
  )
}

interface AskData { title: string; text: string; options: string[]; details?: Record<string, string>; reasonFor?: string[]; kind?: string; expiresAt: number }

/** The chat card for `missions.ask`: a step's multiple-choice question, with a reason box for choices that need one and a Withdraw button. */
const AskCard: FC<WidgetProps> = ({ data, state, note, act }) => {
  const d = data as AskData
  const [pick, setPick] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  if (state !== 'active') return <Card><Row><strong className="wg-title truncate">{d.title}</strong></Row><Done note={note} /></Card>
  const needs = pick !== null && !!d.reasonFor?.includes(pick)
  return (
    <Card>
      <Row><strong className="wg-title truncate">{d.title}</strong><Chip tone="warn">{d.kind || t('Question')}</Chip></Row>
      <Meta>{d.text}</Meta>
      <Meta>{`Answer by ${clock(d.expiresAt, { hour: 'numeric', minute: '2-digit' })}, or the step goes on with its own judgement.`}</Meta>
      <Actions>
        {d.options.map((o) => <Button key={o} type="button" size="sm" variant={pick === o ? 'primary' : undefined} title={d.details?.[o]} onClick={() => (d.reasonFor?.includes(o) ? setPick(o) : void act('answer', { choice: o }))}>{o}</Button>)}
      </Actions>
      {Object.keys(d.details ?? {}).length > 0 && <ul className="list">{d.options.filter((o) => d.details?.[o]).map((o) => <li key={o}><Meta>{o}: {d.details![o]}</Meta></li>)}</ul>}
      {needs && (
        <>
          <textarea className="input" rows={2} maxLength={500} aria-label={t('Why this choice')} value={why} onChange={(e) => setWhy(e.target.value)} />
          <Actions><Button type="button" size="sm" variant="primary" disabled={!why.trim()} onClick={() => void act('answer', { choice: pick!, reason: why.trim() })}>{t('Send answer')}</Button></Actions>
        </>
      )}
      <Actions><ActionButton label={t('Withdraw')} onClick={() => void act('withdraw')} /></Actions>
    </Card>
  )
}
export const renderers: Record<string, FC<WidgetProps>> = { 'missions.need': NeedCard, 'missions.ask': AskCard }
