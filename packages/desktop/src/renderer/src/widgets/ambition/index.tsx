import type { AmbitionPlanData } from '@boathouse/protocol'
import { useState, type FC } from 'react'
import { Card, Chip, Row, type WidgetProps } from '../kit'

const VERDICT = { pass: 'verified', fail: 'failed', unverified: 'not verified' } as const

/** The Bot's plan for a task: one muted line, click to see all four fields and how it was checked. */
const PlanCard: FC<WidgetProps> = ({ data }) => {
  const d = data as AmbitionPlanData
  const [open, setOpen] = useState(false)
  const rows: [string, string | undefined][] = [['Altitude', d.altitude], ['Depth', d.depth], ['Range', d.range], ['Verify', d.verify], ['Verdict', d.verdict && VERDICT[d.verdict]], ['Judge', d.judge], ['Evidence', d.evidence]]
  return (
    <Card label="Plan">
      <button type="button" className="wg-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="wg-meta truncate">Plan: ↑ {d.altitude || '-'} · ⌖ {d.depth || '-'} · ⇄ {d.range || '-'}</span>
        {d.verdict && <Chip tone={d.verdict === 'pass' ? 'ok' : d.verdict === 'fail' ? 'bad' : undefined}>{VERDICT[d.verdict]}</Chip>}
      </button>
      {open && rows.filter(([, v]) => v).map(([k, v]) => <Row key={k}><span className="wg-meta">{k}</span><span className="wg-meta-line">{v}</span></Row>)}
    </Card>
  )
}
// The card is read-only, but the owner can still expand it once the plan is done.
;(PlanCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

export const renderers: Record<string, FC<WidgetProps>> = { 'ambition.plan': PlanCard }
