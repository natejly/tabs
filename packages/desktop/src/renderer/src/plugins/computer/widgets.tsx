import type { FC } from 'react'
import { useViewActive } from '../../components/KeepAlive'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { Icon } from '../../components/icons'
import { useApp } from '../../context'
import { KIND_ICON, reveal, saveAs } from '../../lib/delivered'
import { displayName, fmtSize } from '../../lib/uploads'
import { emit, requestPane } from '../../lib/bus'
import { grantScreen, requestTakeover } from './screen'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../../widgets/kit'

const HANDOFF: Record<string, string> = { login: 'Sign-in', '2fa': 'Verification code', captcha: 'Captcha', payment: 'Payment', help: 'Help' }

interface DFile { id: string; name: string; size: number; kind: string; version: number }
const ext = (n: string) => /\.([a-z0-9]{1,5})$/i.exec(n)?.[1]?.toUpperCase() ?? 'FILE'

function Delivered({ data }: WidgetProps) {
  const { openBeside } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const files: DFile[] = Array.isArray(data?.files) ? data.files : []
  const guard = (p: Promise<unknown>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <Card label="Delivered">
      <Row><strong className="wg-title">Delivered</strong><Meta>{files.length} file{files.length === 1 ? '' : 's'}{data?.zipped ? ' (zipped)' : ''}</Meta></Row>
      {data?.note ? <Row><Meta>{String(data.note)}</Meta></Row> : null}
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
            <ActionButton label="Save as…" onClick={() => guard(saveAs(f.id))} />
            <ActionButton label="Reveal" onClick={() => guard(reveal(f.id))} />
          </Actions>
        </div>
      ))}
      {err && <Row><span className="error-text" role="alert">{err}</span></Row>}
    </Card>
  )
}

function NewFiles({ data, state, act }: WidgetProps) {
  const files: { path: string; name: string; size: number }[] = Array.isArray(data?.files) ? data.files : []
  const [picking, setPicking] = useState(false)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const names = files.slice(0, 4).map((f) => displayName(f.name, 40)).join(', ') + (files.length > 4 ? ` and ${files.length - 4} more` : '')
  return (
    <Card label="New files">
      <Row><Icon name="terminal" size={14} /><span className="wg-meta-line">{files.length} new file{files.length === 1 ? '' : 's'} in {String(data?.bot ?? 'the')}’s computer: {names}</span></Row>
      {picking && files.map((f, i) => (
        <label key={f.path} className="wg-task">
          <input type="checkbox" checked={sel.has(i)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n })} />
          <span className="truncate grow">{displayName(f.name, 60)}</span><Meta>{fmtSize(f.size)}</Meta>
        </label>
      ))}
      {state === 'active' && (
        <Actions>
          {picking ? (
            <>
              <ActionButton primary label="Deliver selected" disabled={!sel.size} onClick={() => void act('pick', { sel: [...sel].join(',') })} />
              <ActionButton label="Back" onClick={() => setPicking(false)} />
            </>
          ) : (
            <>
              <ActionButton primary label="Deliver all" onClick={() => void act('deliverAll')} />
              <ActionButton label="Pick…" onClick={() => setPicking(true)} />
              <ActionButton label="Dismiss" onClick={() => void act('dismiss')} />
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
  return <button type="button" className="wg-shot" onClick={onOpen} aria-label="Take control of the screen"><img src={url} alt="The bot's screen" /></button>
}

function Handoff({ data, state, act }: WidgetProps) {
  const id = String(data?.agentId ?? '')
  const take = () => { grantScreen(id); requestTakeover(id); requestPane('Computer'); emit('take-control', id) }
  const reason = HANDOFF[String(data?.reason ?? '')] ?? 'Help'
  return (
    <Card label="Needs you">
      <Row><strong className="wg-title">{reason}</strong></Row>
      <Row><span className="wg-meta-line">{String(data?.message ?? '')}</span></Row>
      {state === 'active' && id && <HandoffShot id={id} onOpen={take} />}
      {state === 'active' && (
        <Actions>
          <ActionButton primary label="Open screen" onClick={() => { grantScreen(id); requestPane('Computer') }} />
          <ActionButton label="Take control" onClick={take} />
          <ActionButton label="Cancel" onClick={() => void act('cancel')} />
        </Actions>
      )}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'computer.delivered': Delivered, 'computer.newfiles': NewFiles, 'computer.handoff': Handoff }
