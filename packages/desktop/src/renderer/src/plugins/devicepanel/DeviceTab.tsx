import { useCallback, useEffect, useRef, useState } from 'react'
import { rawFetch, rawOk, req, errText } from '../../api'
import { useApp } from '../../context'
import type { TabViewProps } from '../../lib/tabKinds'
import { registerTabKind } from '../../lib/tabKinds'
import { openItem } from '../../lib/stage'
import { Button, EmptyState, Select, type SelectOption } from '../../ui'
import './devicepanel.css'

interface Sim { udid: string; name: string; os: string; booted: boolean }
const base = '/api/devicepanel/sims'

/** The device panel: pick a Simulator, watch its screen (a screenshot about once a second) and click to tap, drag to swipe. Tapping needs idb on the Mac; a missing idb shows as a toast. */
function DeviceTab({ tab }: TabViewProps) {
  const { toast } = useApp()
  const [sims, setSims] = useState<Sim[] | null>(null)
  const [id, setId] = useState('')
  const [src, setSrc] = useState('')
  const drag = useRef<{ x: number; y: number } | null>(null)
  const load = useCallback(() => req<{ sims: Sim[] }>('GET', base).then((r) => { setSims(r.sims); setId((cur) => cur && r.sims.some((s) => s.udid === cur) ? cur : r.sims.find((s) => s.booted)?.udid ?? '') }).catch(() => setSims([])), [])
  useEffect(() => { void load() }, [load])
  const sim = sims?.find((s) => s.udid === id)
  useEffect(() => {
    if (!sim?.booted) { setSrc(''); return }
    let dead = false, url = ''
    const tick = async () => { try { const b = await (await rawOk(await rawFetch(`${base}/${sim.udid}/screenshot`))).blob(); if (dead) return; const next = URL.createObjectURL(b); setSrc(next); if (url) URL.revokeObjectURL(url); url = next } catch { /* next tick */ } }
    void tick(); const t = setInterval(tick, 1000)
    return () => { dead = true; clearInterval(t); if (url) URL.revokeObjectURL(url) }
  }, [sim?.udid, sim?.booted])
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await load() } catch (e) { toast(errText(e)) } }
  const input = (body: object) => req('POST', `${base}/${id}/input`, body).catch((e) => toast(errText(e)))
  const at = (e: React.MouseEvent<HTMLImageElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } }
  if (!sims) return null
  if (!sims.length) return <div className="stage-panel"><EmptyState title="No iOS Simulators found" desc="Install Xcode and create a simulator, then reopen this panel." /></div>
  const opts: SelectOption[] = sims.map((s) => ({ value: s.udid, label: `${s.name} (${s.os})${s.booted ? '' : ' - closed'}` }))
  return (
    <div className="dv" data-testid="device-panel" data-ref={tab.ref}>
      <div className="dv-bar">
        <Select value={id} onChange={setId} options={opts} placeholder="Pick a simulator" label="Simulator" />
        {sim && !sim.booted && <Button size="sm" onClick={() => void act(() => req('POST', `${base}/${id}/boot`))}>Open</Button>}
        {sim?.booted && <><Button size="sm" variant="secondary" onClick={() => void input({ t: 'home' })}>Home</Button><Button size="sm" variant="secondary" onClick={() => void act(() => req('POST', `${base}/${id}/shutdown`))}>Close</Button></>}
      </div>
      <div className="dv-screen">{src && <img className="dv-img" src={src} alt="Simulator screen" draggable={false}
        onMouseDown={(e) => { drag.current = at(e) }}
        onMouseUp={(e) => { const a = drag.current, b = at(e); drag.current = null; if (!a) return; void (Math.hypot(a.x - b.x, a.y - b.y) > 0.03 ? input({ t: 'swipe', x: a.x, y: a.y, x2: b.x, y2: b.y }) : input({ t: 'tap', ...b })) }} />}</div>
    </div>
  )
}

export function DeviceLauncher({ agentId }: { agentId?: string }) {
  if (!agentId) return null
  return (
    <section className="pane-section" aria-label="Simulator" data-testid="bot-devices">
      <h3 className="pane-title">Simulator</h3>
      <p className="hint">Watch and drive an iOS Simulator beside your work. The Bot's device tools ask before they tap or type.</p>
      <Button size="sm" variant="secondary" onClick={() => openItem({ kind: 'device', ref: 'sim', botId: agentId, title: 'Simulator' }, { beside: true })}>Open device panel</Button>
    </section>
  )
}

registerTabKind({ kind: 'device', icon: 'phone', title: (t) => t.title || 'Simulator', component: DeviceTab })
