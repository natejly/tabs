import type { MeetingCardData } from '@boathouse/protocol'
import type { FC } from 'react'
import { useApp } from '../../context'
import { useRecorder } from './hooks'
import { clock } from './lib/text'
import { recorder } from './lib/recorder'
import { useNow, Button } from '../../ui'
import { Actions, Card, Chip, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { t } from '../../../../shared/i18n'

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
      <Row><Meta>{dur} · {d.hasThem ? t('Me + Them') : t('Me')}</Meta></Row>
      <Actions>
        {d.fileId && <Button type="button" onClick={() => openBeside({ type: 'file', id: d.fileId!, title: d.title, kind: 'md' })} size="sm">{t('Open notes')}</Button>}
        {live && <Button type="button" onClick={() => openBeside({ type: 'meeting', id: d.meetingId, title: d.title })} size="sm">{t('Open')}</Button>}
        {live && mine && <Button type="button" onClick={() => void recorder.stop()} variant="danger" size="sm">{t('Stop')}</Button>}
      </Actions>
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'meetings.card': MeetingCard }
