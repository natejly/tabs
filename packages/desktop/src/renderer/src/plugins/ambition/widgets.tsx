import { AMBITION_JUDGE_LABEL, type AmbitionPlanData } from '@boathouse/protocol'
import { useState, type FC } from 'react'
import { Card, Chip, Row, type WidgetProps } from '../../widgets/kit'
import { t } from '../../../../shared/i18n'

const VERDICT = { pass: 'verified', fail: 'failed', unverified: 'not verified' } as const

/** The Bot's plan for a task: one muted line, click to see the plan and how it was checked. */
const PlanCard: FC<WidgetProps> = ({ data }) => {
  const d = data as AmbitionPlanData
  const [open, setOpen] = useState(false)
  const rows: [string, string | undefined][] = [['Goal', d.altitude], ['Approach', d.depth], ['Borrowed from', d.range], ['Check', d.verify], ['Evidence', d.evidence], ['Why', d.verdict && d.verdict !== 'pass' ? d.reason : ''], ['Checked by', d.judge && AMBITION_JUDGE_LABEL[d.judge]]]
  return (
    <Card label={t('Plan')}>
      <button type="button" className="wg-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="wg-meta truncate">{d.altitude || d.verify || d.evidence || t('Plan')}</span>
        {d.verdict && <Chip tone={d.verdict === 'pass' ? 'ok' : d.verdict === 'fail' ? 'bad' : undefined}>{VERDICT[d.verdict]}</Chip>}
      </button>
      {open && rows.filter(([, v]) => v).map(([k, v]) => <Row key={k}><span className="wg-meta">{k}</span><span className="wg-meta-line">{v}</span></Row>)}
    </Card>
  )
}
// The card is read-only, but the owner can still expand it once the plan is done.
;(PlanCard as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

export const renderers: Record<string, FC<WidgetProps>> = { 'ambition.plan': PlanCard }
