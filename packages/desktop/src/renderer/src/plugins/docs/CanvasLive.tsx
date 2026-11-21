import type { Canvas, Routine } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { Icon } from '../../components/icons'
import { itemFor, openItem } from '../../lib/stage'
import { buildCron, FREQUENCIES, WEEKDAYS, type Frequency } from '../../lib/routines'
import { REFRESH_PRESETS, refreshing, statusLine } from '../../lib/canvasLive'
import { ContextMenu, Modal, Tip, useNow, type MenuLeaf, Button, Field, Select } from '../../ui'

const PRESENCE_MS = 4000

/** What the Bot is doing to this canvas right now: a linked refresh run, or an agent write in the last few seconds (the update event says who wrote it). */
export function useCanvasPresence(canvasId: string, routine?: Routine): 'refresh' | 'edit' | null {
  const { subscribeCanvas } = useApp()
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = subscribeCanvas((m) => {
      if (m.type !== 'updated' || m.id !== canvasId || m.by !== 'agent') return
      setEditing(true)
      clearTimeout(t)
      t = setTimeout(() => setEditing(false), PRESENCE_MS)
    })
    return () => { off(); clearTimeout(t); setEditing(false) }
  }, [subscribeCanvas, canvasId])
  const now = useNow(30_000, !!routine)
  return refreshing(routine, now) ? 'refresh' : editing ? 'edit' : null
}

function CustomSchedule({ onClose, onPick }: { onClose(): void; onPick(cron: string): void }) {
  const [freq, setFreq] = useState<Frequency>('daily')
  const [time, setTime] = useState('08:00')
  const [dow, setDow] = useState('1')
  return (
    <Modal size="sm" title="Keep this updated" onClose={onClose} footer={<><Button type="button" onClick={onClose}>Cancel</Button><Button type="button" onClick={() => onPick(buildCron(freq, time, dow))} variant="primary">Keep updated</Button></>}>
      <div className="stack gap">
        <Field label="How often">{(id) => <Select id={id} label="How often" value={freq} onChange={(v) => setFreq(v as Frequency)} options={FREQUENCIES} />}</Field>
        {freq === 'weekly' && <Field label="Day">{(id) => <Select id={id} label="Day" value={dow} onChange={setDow} options={WEEKDAYS} />}</Field>}
        <label className="stack gap">{freq === 'hourly' ? 'Minute past the hour' : 'Time'}<input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      </div>
    </Modal>
  )
}

/** Keep-updated state for a canvas: the schedule menu items (a group, for a "⋯" menu), the status line, and the Custom… dialog to render. Shared by the bar and the Stage-tab menu. */
export function useKeepUpdated(canvas: Canvas | null, routine?: Routine) {
  const now = useNow(60_000)
  const [custom, setCustom] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const linked = !!canvas?.refresh
  const fail = (e: unknown) => setErr(errText(e))
  const keep = (cron: string) => { if (!canvas) return; setCustom(false); setErr(null); void api.keepCanvasUpdated(canvas.id, cron).catch(fail) }
  const items: MenuLeaf[] = canvas ? [
    ...REFRESH_PRESETS.map((p): MenuLeaf => ({ label: p.label, checked: routine?.cron === p.cron, onSelect: () => keep(p.cron) })),
    { label: 'Custom…', onSelect: () => setCustom(true) },
    ...(routine && linked ? [{ label: 'Refresh now', onSelect: () => void api.runRoutine(routine.id).catch(fail) }] : []),
    ...(linked ? [{ label: 'Stop keeping updated', onSelect: () => void api.stopCanvasUpdates(canvas.id).catch(fail) }] : []),
  ] : []
  const paused = routine ? routine.state !== 'active' : false
  const text = canvas ? statusLine({ updatedAt: canvas.updatedAt, linked, nextRunAt: routine?.nextRunAt, paused, now }) : ''
  return { items, text, err, linked, paused, dialog: custom ? <CustomSchedule onClose={() => setCustom(false)} onPick={keep} /> : null }
}

/** The header's kind slot for a canvas outside a Stage tab: "Updated 9:00 AM · next 10:00 AM" with a live dot while a routine keeps it current, a Keep-updated menu, and the pin toggle. */
export function CanvasLiveBar({ canvas, routine }: { canvas: Canvas; routine?: Routine }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const k = useKeepUpdated(canvas, routine)
  return (
    <>
      <span className="canvas-status hint" title={k.err ?? k.text}>{k.linked && <span className="live-dot" aria-hidden="true" />}<span className="truncate">{k.err ?? k.text}</span></span>
      <Tip label={k.linked ? 'Keeping this updated' : 'Keep this updated'}><Button type="button" aria-label="Keep this updated" aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }) }} variant="ghost" size="sm" className="icon"><Icon name="routines" size={14} /></Button></Tip>
      <Tip label={canvas.pinned ? 'Unpin' : 'Pin'}><Button type="button" aria-label={canvas.pinned ? 'Unpin' : 'Pin'} aria-pressed={!!canvas.pinned} onClick={() => void api.pinCanvas(canvas.id, !canvas.pinned).catch(() => {})} variant="ghost" size="sm" className="icon"><Icon name="pin" size={14} /></Button></Tip>
      {at && <ContextMenu x={at.x} y={at.y} items={k.items} onClose={() => setAt(null)} />}
      {k.dialog}
    </>
  )
}

const OPEN_KEY = 'boathouse.pinnedCardOpen'
const readOpen = () => { try { return localStorage.getItem(OPEN_KEY) !== '0' } catch { return true } }

/** Floating card on the canvas surface (left): this Bot's pinned canvases; a click switches the viewer to that one. Hidden when nothing is pinned. */
export function PinnedCard({ canvasId, agentId }: { canvasId: string; agentId: string }) {
  const { subscribeCanvas, routines } = useApp()
  const [rows, setRows] = useState<Omit<Canvas, 'html'>[]>([])
  const [open, setOpen] = useState(readOpen)
  const dead = useRef(false)
  const load = useCallback(() => { void api.canvases(agentId).then((l) => { if (!dead.current) setRows(l.filter((c) => c.pinned)) }).catch(() => {}) }, [agentId])
  useEffect(() => { dead.current = false; load(); const off = subscribeCanvas(load); return () => { dead.current = true; off() } }, [load, subscribeCanvas])
  if (!rows.length) return null
  const toggle = () => { setOpen((o) => { try { localStorage.setItem(OPEN_KEY, o ? '0' : '1') } catch { /* storage blocked */ } return !o }) }
  const live = (c: Omit<Canvas, 'html'>) => !!c.refresh && routines.find((r) => r.id === c.refresh!.routineId)?.state === 'active'
  return (
    <div className="canvas-pinned" role="region" aria-label="Pinned canvases">
      <button type="button" className="canvas-pinned-head" aria-expanded={open} onClick={toggle}><Icon name="pin" size={12} /><span className="grow">Pinned</span><span className="hint tnum">{rows.length}</span></button>
      {open && (
        <ul className="canvas-pinned-list">
          {rows.map((c) => (
            <li key={c.id} className="canvas-pinned-row">
              <button type="button" className="canvas-pinned-open truncate" aria-current={c.id === canvasId ? 'true' : undefined} onClick={() => { if (c.id !== canvasId) openItem(itemFor({ type: 'canvas', id: c.id, title: c.title, version: c.version }, agentId)) }}>
                {live(c) && <span className="live-dot" role="img" aria-label="Updates automatically" />}
                <span className="truncate">{c.title}</span>
              </button>
              <Tip label="Unpin"><Button type="button" aria-label={`Unpin ${c.title}`} onClick={() => void api.pinCanvas(c.id, false).catch(() => {})} variant="ghost" size="sm" className="icon"><Icon name="pin" size={12} /></Button></Tip>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
