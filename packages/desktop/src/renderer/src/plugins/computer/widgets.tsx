import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { api } from '../../api'
import { Icon } from '../../components/icons'
import { displayName, fmtSize } from '../../lib/uploads'
import { emit, requestPane } from '../../lib/bus'
import { grantScreen, requestTakeover } from './screen'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { Checkbox } from '../../ui'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

const HANDOFF: Record<string, string> = { login: 'Sign-in', '2fa': 'Verification code', captcha: 'Captcha', payment: 'Payment', help: 'Help' }

function NewFiles({ data, state, act }: WidgetProps) {
  const files: { path: string; name: string; size: number }[] = Array.isArray(data?.files) ? data.files : []
  const [picking, setPicking] = useState(false)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const names = files.slice(0, 4).map((f) => displayName(f.name, 40)).join(', ') + (files.length > 4 ? ` and ${files.length - 4} more` : '')
  return (
    <Card label={t('New files')}>
      <Row><Icon name="terminal" size={14} /><span className="wg-meta-line">{t('{length} new file{v1} in {v2}’s computer: {names}', { length: files.length, v1: files.length === 1 ? '' : 's', v2: String(data?.bot ?? 'the'), names })}</span></Row>
      {picking && files.map((f, i) => (
        <Checkbox key={f.path} className="wg-task" checked={sel.has(i)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n })} label={<><span className="truncate grow">{displayName(f.name, 60)}</span><Meta>{fmtSize(f.size)}</Meta></>} />
      ))}
      {state === 'active' && (
        <Actions>
          {picking ? (
            <>
              <ActionButton primary label={t('Deliver selected')} disabled={!sel.size} onClick={() => void act('pick', { sel: [...sel].join(',') })} />
              <ActionButton label={t('Back')} onClick={() => setPicking(false)} />
            </>
          ) : (
            <>
              <ActionButton primary label={t('Deliver all')} onClick={() => void act('deliverAll')} />
              <ActionButton label={t('Pick…')} onClick={() => setPicking(true)} />
              <ActionButton label={t('Dismiss')} onClick={() => void act('dismiss')} />
            </>
          )}
        </Actions>
      )}
    </Card>
  )
}

const SHOT_MS = 3000

/** The bot's screen while the handoff is pending: refreshes every few seconds, keeps the last image on any error (a 429 included). */
function HandoffShot({ id, onOpen }: { id: string; onOpen: () => void }) {
  const viewActive = useViewActive()
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let off = false
    let cur: string | null = null
    const tick = async () => {
      if (document.hidden) return
      try {
        const next = URL.createObjectURL(new Blob([await api.bytes(`/api/agents/${encodeURIComponent(id)}/display/screenshot`)], { type: 'image/jpeg' }))
        if (off) return URL.revokeObjectURL(next)
        if (cur) URL.revokeObjectURL(cur)
        setUrl((cur = next))
      } catch { /* keep the last image */ }
    }
    void tick()
    const t = viewActive ? setInterval(() => void tick(), SHOT_MS) : undefined
    return () => { off = true; clearInterval(t); if (cur) URL.revokeObjectURL(cur) }
  }, [id, viewActive])
  if (!url) return null
  return <button type="button" className="wg-shot" onClick={onOpen} aria-label={t('Take control of the screen')}><img src={url} alt={t('The bot\'s screen')} /></button>
}

function Handoff({ data, state, act }: WidgetProps) {
  const id = String(data?.agentId ?? '')
  const take = () => { grantScreen(id); requestTakeover(id); requestPane('Computer'); emit('take-control', id) }
  const reason = HANDOFF[String(data?.reason ?? '')] ?? 'Help'
  return (
    <Card label={t('Needs you')}>
      <Row><strong className="wg-title">{reason}</strong></Row>
      <Row><span className="wg-meta-line">{String(data?.message ?? '')}</span></Row>
      {state === 'active' && id && <HandoffShot id={id} onOpen={take} />}
      {state === 'active' && (
        <Actions>
          <ActionButton primary label={t('Open screen')} onClick={() => { grantScreen(id); requestPane('Computer') }} />
          <ActionButton label={t('Take control')} onClick={take} />
          <ActionButton label={t('Cancel')} onClick={() => void act('cancel')} />
        </Actions>
      )}
    </Card>
  )
}

/** A Bot wants its computer and it is off. Only this button (or asking in chat) starts it. */
function Start({ data, state, note, act }: WidgetProps) {
  const vm = Number(data?.vmGb ?? 0)
  return (
    <Card label={t('Computer is off')}>
      <Row><strong className="wg-title">{t('Start {name}\'s computer?', { name: String(data?.bot ?? '') })}</strong></Row>
      <Row><span className="wg-meta-line">{t('It starts a Linux container on this computer, using up to {gb} GB of memory and 2 processor cores. The first start downloads a few GB.', { gb: Number(data?.memoryGb ?? 2) })}</span></Row>
      {vm > 0 && <Row><span className="wg-meta-line">{t('If Docker is not running, its virtual machine starts too, with up to {gb} GB of memory.', { gb: vm })}</span></Row>}
      {note && <Row><span className="wg-meta-line" role="status">{note}</span></Row>}
      {state === 'active' && <Actions><ActionButton primary label={t('Start the computer')} onClick={() => void act('start')} /></Actions>}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'computer.newfiles': NewFiles, 'computer.handoff': Handoff, 'computer.start': Start }
