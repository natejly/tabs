import type { MeetingCardData } from '@boathouse/protocol'
import type { FC } from 'react'
import { useApp } from '../../context'
import { useRecorder } from '../../components/meetings/hooks'
import { clock } from '../../lib/meetings/text'
import { recorder } from '../../lib/meetings/recorder'
import { useNow } from '../../ui'
import { Actions, Card, Chip, Meta, Row, type WidgetProps } from '../../widgets/kit'

const LABEL = { live: 'Recording', processing: 'Writing notes…', ended: 'Ended', failed: 'Failed' } as const

const MeetingCard: FC<WidgetProps> = ({ data }) => {
  const d = data as MeetingCardData
  const { openBeside } = useApp()
  const r = useRecorder()
  const live = d.state === 'live'
  const now = useNow(1000, live)
  const mine = r.meeting?.id === d.meetingId && r.phase === 'recording'
  const dur = clock((d.endedAt ?? (live ? now : d.startedAt)) - d.startedAt)
  return (
    <Card>
      <Row><strong className="wg-title truncate">{d.title}</strong><Chip>{LABEL[d.state] ?? d.state}</Chip></Row>
      <Row><Meta>{dur} · {d.hasThem ? 'Me + Them' : 'Me'}</Meta></Row>
      <Actions>
        {d.fileId && <button type="button" className="btn sm" onClick={() => openBeside({ type: 'file', id: d.fileId!, title: d.title, kind: 'md' })}>Open notes</button>}
        {live && <button type="button" className="btn sm" onClick={() => openBeside({ type: 'meeting', id: d.meetingId, title: d.title })}>Open</button>}
        {live && mine && <button type="button" className="btn sm danger" onClick={() => void recorder.stop()}>Stop</button>}
      </Actions>
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'meetings.card': MeetingCard }
