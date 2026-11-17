import type { FC } from 'react'
import { useState } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { useApp } from '../../context'
import { KIND_ICON, reveal } from '../../lib/delivered'
import { displayName, fmtSize } from '../../lib/uploads'
import { ActionButton, Actions, Card, Chip, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { WrongButton } from '../insight/WrongButton'

interface HFile { id: string; name: string; size: number; kind: string; version: number }
type Status = 'done' | 'partial' | 'needs' | 'unverified'
const CHIP: Record<Status, string> = { done: 'Done', partial: 'Partly done', needs: 'Needs you', unverified: 'Not verified' }
const ext = (n: string) => /\.([a-z0-9]{1,5})$/i.exec(n)?.[1]?.toUpperCase() ?? 'FILE'
/** "a; b; c +2" */
const join = (xs: string[]) => xs.slice(0, 3).join('; ') + (xs.length > 3 ? ` +${xs.length - 3}` : '')
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** The closing card of a working turn: what it made, what is done, what is not, and what needs the owner. */
const Handoff: FC<WidgetProps> = ({ data, state, act, createdAt }) => {
  const { openBeside } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const status: Status = data?.status in CHIP ? data.status : 'partial'
  const files: HFile[] = Array.isArray(data?.files) ? data.files : []
  const rows: [string, string[]][] = [['Done', list(data?.done)], ['Not done', list(data?.notDone)], ['Needs you', list(data?.needs)]]
  const guard = (p: Promise<unknown>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <Card label="Handoff">
      {!(status === 'done' && files.length) && <Row><Chip tone={status === 'done' ? 'ok' : status === 'needs' ? 'bad' : undefined}>{data?.failedOnly ? "Didn't finish" : CHIP[status]}</Chip></Row>}
      {rows.filter(([, xs]) => xs.length).map(([k, xs]) => <Row key={k}><span className="wg-meta-line"><strong>{k}:</strong> {join(xs)}</span></Row>)}
      {files.map((f) => (
        <div key={f.id} className="wg-file">
          <Row>
            <Icon name={KIND_ICON[f.kind] ?? 'file'} size={14} />
            <span className="truncate grow wg-name" title={displayName(f.name, 200)}>{displayName(f.name, 60)}</span>
            <span className="wg-chip">{ext(f.name)}</span>
            <Meta>{fmtSize(f.size)}</Meta>
          </Row>
          <Actions>
            <ActionButton label="Open" onClick={() => openBeside({ type: 'file', id: f.id, title: f.name, version: f.version, kind: f.kind })} />
            <ActionButton label="Reveal" onClick={() => guard(reveal(f.id))} />
          </Actions>
        </div>
      ))}
      {state === 'active' && data?.resume && <Actions><ActionButton primary label="Approve and resume" onClick={() => void act('resume')} /></Actions>}
      {err && <Row><span className="error-text" role="alert">{err}</span></Row>}
      <WrongButton at={createdAt} />
    </Card>
  )
}
// Open and Reveal stay usable once the card is closed.
;(Handoff as FC<WidgetProps> & { alwaysEnabled?: boolean }).alwaysEnabled = true

export const renderers: Record<string, FC<WidgetProps>> = { 'handoff.summary': Handoff }
