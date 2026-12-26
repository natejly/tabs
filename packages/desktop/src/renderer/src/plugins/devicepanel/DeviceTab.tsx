import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Icon } from '../../components/icons'
import { rawFetch, rawOk, req, errText } from '../../api'
import { useApp } from '../../context'
import type { TabViewProps } from '../../lib/tabKinds'
import { registerTabKind } from '../../lib/tabKinds'
import { openItem } from '../../lib/stage'
import { useSources } from './DeviceSources'
import { Button, EmptyState, Select, Switch, type SelectOption } from '../../ui'
import { t } from '../../../../shared/i18n'
import './devicepanel.css'

interface Sim { udid: string; name: string; os: string; booted: boolean }
interface Ax { label: string; type: string; x: number; y: number; w: number; h: number }
const base = '/api/devicepanel/sims'
/** `?source=` picks another Mac, a cloud service or a pool (empty: this Mac). */
const qs = (source?: string) => (source && source !== 'local' ? `?source=${encodeURIComponent(source)}` : '')

// ---- the floating copy: one small store shared by the panel's Float button and the overlay ----
let floating = { on: false, udid: '' }
const subs = new Set<() => void>()
export const setFloat = (on: boolean, udid = floating.udid): void => { floating = { on, udid }; subs.forEach((f) => f()) }
export const useFloat = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => floating)

// ---- the Tools drawer's option sets ----
const TEXT_SIZES: SelectOption[] = ['extra-small', 'small', 'medium', 'large', 'extra-large', 'extra-extra-large', 'extra-extra-extra-large', 'accessibility-medium', 'accessibility-large', 'accessibility-extra-large', 'accessibility-extra-extra-large', 'accessibility-extra-extra-extra-large']
  .map((v) => ({ value: v, label: v.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()) }))
const PLACES: SelectOption[] = [{ value: '37.7749,-122.4194', get label() { return t('San Francisco') } }, { value: '40.7128,-74.0060', get label() { return t('New York') } }, { value: '51.5074,-0.1278', get label() { return t('London') } }, { value: '35.6762,139.6503', get label() { return t('Tokyo') } }, { value: '-33.8688,151.2093', get label() { return t('Sydney') } }]
const SERVICES: SelectOption[] = ['photos', 'camera', 'location', 'location-always', 'contacts', 'calendar', 'reminders', 'microphone', 'motion', 'media-library', 'siri', 'all'].filter((s) => s !== 'camera')
  .map((v) => ({ value: v, label: v === 'all' ? 'All permissions' : v.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()) }))
const ACTIONS: SelectOption[] = [{ value: 'grant', get label() { return t('Grant') } }, { value: 'revoke', get label() { return t('Revoke') } }, { value: 'reset', get label() { return t('Ask again') } }]

function Tools({ id, source, run }: { id: string; source: string; run: (body: object) => void }) {
  const [apps, setApps] = useState<{ installed: string[]; running: string[] }>({ installed: [], running: [] })
  const [app, setApp] = useState(''), [svc, setSvc] = useState('photos'), [act, setAct] = useState('grant'), [size, setSize] = useState('large'), [place, setPlace] = useState(PLACES[0]!.value)
  const [dark, setDark] = useState(false), [contrast, setContrast] = useState(false), [vo, setVo] = useState(false)
  const [title, setTitle] = useState('Test'), [body, setBody] = useState('Test notification')
  const loadApps = useCallback(() => req<{ installed: string[]; running: string[] }>('GET', `${base}/${id}/apps`).then((r) => { setApps(r); setApp((a) => a || r.running[0] || r.installed[0] || '') }).catch(() => undefined), [id])
  useEffect(() => { void loadApps() }, [loadApps])
  const appOpts: SelectOption[] = apps.installed.map((v) => ({ value: v, label: apps.running.includes(v) ? `${v} (running)` : v }))
  const [lat, lon] = place.split(',').map(Number)
  return (
    <div className="dv-tools" data-testid="device-tools">
      <Switch label={t('Dark mode')} showLabel checked={dark} onChange={(on) => { setDark(on); run({ t: 'appearance', mode: on ? 'dark' : 'light' }) }} />
      <Switch label={t('Increase contrast')} showLabel checked={contrast} onChange={(on) => { setContrast(on); run({ t: 'contrast', on }) }} />
      <Switch label={t('VoiceOver')} showLabel checked={vo} onChange={(on) => { setVo(on); run({ t: 'voiceover', on }) }} />
      <div className="dv-row"><span className="dv-lbl">{t('Text size')}</span><Select value={size} onChange={(v) => { setSize(v); run({ t: 'textSize', size: v }) }} options={TEXT_SIZES} label={t('Text size')} /></div>
      <div className="dv-row"><span className="dv-lbl">{t('Location')}</span><Select value={place} onChange={setPlace} options={PLACES} label={t('Mock location')} />
        <Button size="sm" variant="secondary" onClick={() => run({ t: 'location', lat, lon })}>{t('Set')}</Button><Button size="sm" variant="ghost" onClick={() => run({ t: 'clearLocation' })}>{t('Clear')}</Button></div>
      <div className="dv-row"><span className="dv-lbl">{t('App')}</span><Select value={app} onChange={setApp} options={appOpts} label={t('App')} placeholder={t('Pick an app')} /><Button size="sm" variant="ghost" icon="redo" aria-label={t('Refresh apps')} tip="Refresh apps" onClick={() => void loadApps()} /></div>
      <div className="dv-row"><span className="dv-lbl">{t('Permission')}</span><Select value={act} onChange={setAct} options={ACTIONS} label={t('Action')} /><Select value={svc} onChange={setSvc} options={SERVICES} label={t('Permission')} />
        <Button size="sm" variant="secondary" disabled={!app} onClick={() => run({ t: 'permission', action: act, service: svc, bundle: app })}>{t('Apply')}</Button></div>
      <div className="dv-row"><span className="dv-lbl">{t('Test push')}</span><input className="dv-in" aria-label={t('Push title')} value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} /><input className="dv-in" aria-label={t('Push message')} value={body} maxLength={300} onChange={(e) => setBody(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!app} onClick={() => run({ t: 'push', bundle: app, title, body })}>{t('Send')}</Button></div>
    </div>
  )
}

/** The device view: pick a Simulator, watch its screen (screenshots back to back, about as fast as simctl returns them), click to tap, drag to swipe. Tapping needs idb on the Mac; a missing idb shows as a toast. */
export function DeviceView({ floatMode, onClose }: { floatMode?: boolean; onClose?: () => void }) {
  const { toast, selected } = useApp()
  const fl = useFloat()
  const [sims, setSims] = useState<Sim[] | null>(null)
  const [id, setId] = useState(floatMode ? fl.udid : '')
  const [src, setSrc] = useState('')
  const [source, setSource] = useState('local')
  const sources = useSources()
  const [tools, setTools] = useState(false), [tilt, setTilt] = useState(false), [overlay, setOverlay] = useState(false)
  const [ax, setAx] = useState<Ax[]>([])
  const drag = useRef<{ x: number; y: number } | null>(null)
  const load = useCallback(() => req<{ sims: Sim[] }>('GET', `${base}${qs(source)}`).then((r) => { setSims(r.sims); setId((cur) => cur && r.sims.some((s) => s.udid === cur) ? cur : r.sims.find((s) => s.booted)?.udid ?? '') }).catch((e) => { setSims([]); toast(errText(e)) }), [toast, source])
  useEffect(() => { void load() }, [load])
  const sim = sims?.find((s) => s.udid === id)
  useEffect(() => {
    if (!sim?.booted) { setSrc(''); return }
    let dead = false, url = ''
    const tick = async () => {
      while (!dead) {
        const t0 = Date.now()
        try { const b = await (await rawOk(await rawFetch(`${base}/${sim.udid}/screenshot${qs(source)}`))).blob(); if (dead) return; const next = URL.createObjectURL(b); setSrc(next); if (url) URL.revokeObjectURL(url); url = next } catch { /* next round */ }
        await new Promise((r) => setTimeout(r, Math.max(120, 400 - (Date.now() - t0)))) // ponytail: back-to-back stills; simctl has no frame stream to stdout, so a real video feed would need a helper process
      }
    }
    void tick()
    return () => { dead = true; if (url) URL.revokeObjectURL(url) }
  }, [sim?.udid, sim?.booted, source])
  useEffect(() => {
    if (!overlay || !sim?.booted) { setAx([]); return }
    let dead = false
    const go = () => req<{ items: Ax[] }>('GET', `${base}/${sim.udid}/accessibility${qs(source)}`).then((r) => { if (!dead) setAx(r.items) }).catch((e) => { if (!dead) { setOverlay(false); toast(errText(e)) } })
    void go(); const t = setInterval(go, 2000)
    return () => { dead = true; clearInterval(t) }
  }, [overlay, sim?.udid, sim?.booted, toast, source])
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await load() } catch (e) { toast(errText(e)) } }
  const input = (body: object) => req('POST', `${base}/${id}/input${qs(source)}`, body).catch((e) => toast(errText(e)))
  const tool = (body: object) => { void req('POST', `${base}/${id}/tool${qs(source)}`, body).catch((e) => toast(errText(e))) }
  const at = (e: React.MouseEvent<HTMLImageElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } }
  if (!sims) return null
  const srcSel = sources.length > 1 && <Select value={source} onChange={(v) => { setSource(v); setId('') }} options={sources.map((s) => ({ value: s.id, label: s.name }))} label={t('Device source')} />
  if (!sims.length) return <div className="stage-panel">{srcSel}<EmptyState title={t('No iOS Simulators found')} desc={t('Turn on Use devices in Settings > Serving, install Xcode and create a simulator, then reopen this panel.')} /></div>
  const opts: SelectOption[] = sims.map((s) => ({ value: s.udid, label: `${s.name} (${s.os})${s.booted ? '' : ' - closed'}` }))
  return (
    <div className={`dv${floatMode ? ' floating' : ''}`} data-testid="device-panel">
      <div className="dv-bar">
        {srcSel}
        <Select value={id} onChange={setId} options={opts} placeholder={t('Pick a simulator')} label={t('Simulator')} />
        {sim && !sim.booted && <Button size="sm" onClick={() => void act(() => req('POST', `${base}/${id}/boot${qs(source)}`))}>{t('Open')}</Button>}
        {sim?.booted && <>
          <Button size="sm" variant="ghost" icon="home" aria-label={t('Home')} tip="Home" onClick={() => void input({ t: 'home' })} />
          <Button size="sm" variant="ghost" icon="lock" aria-label={t('Lock')} tip="Lock screen" onClick={() => void input({ t: 'lock' })} />
          <Button size="sm" variant="ghost" icon="reply" aria-label={t('Rotate left')} tip="Rotate left" onClick={() => tool({ t: 'rotate', dir: 'left' })} />
          <Button size="sm" variant="ghost" icon="redo" aria-label={t('Rotate right')} tip="Rotate right" onClick={() => tool({ t: 'rotate', dir: 'right' })} />
          <Button size="sm" variant="ghost" icon="cube" aria-label={t('3D view')} tip="3D view" aria-pressed={tilt} className={tilt ? 'on' : ''} onClick={() => setTilt((v) => !v)} />
          <Button size="sm" variant="ghost" icon="eye" aria-label={t('Accessibility overlay')} tip="Show accessibility elements" aria-pressed={overlay} className={overlay ? 'on' : ''} onClick={() => setOverlay((v) => !v)} />
          <Button size="sm" variant="ghost" icon="tool" aria-label={t('Tools')} tip="Tools" aria-expanded={tools} className={tools ? 'on' : ''} onClick={() => setTools((v) => !v)} />
          {floatMode
            ? <Button size="sm" variant="ghost" icon="expand" aria-label={t('Dock in the Stage')} tip="Dock in the Stage" onClick={() => { openItem({ kind: 'device', ref: 'sim', botId: selected?.id ?? '', title: t('Simulator') }, { beside: true }); onClose?.() }} />
            : <Button size="sm" variant="ghost" icon="popout" aria-label={t('Float over chat')} tip="Float device over chat" onClick={() => setFloat(true, id)} />}
          <Button size="sm" variant="ghost" icon="ban" aria-label={t('Power off')} tip="Power off" onClick={() => void act(() => req('POST', `${base}/${id}/shutdown${qs(source)}`))} />
        </>}
        {floatMode && <Button size="sm" variant="ghost" icon="x" aria-label={t('Hide')} tip="Hide (keeps running)" onClick={onClose} />}
      </div>
      {tools && sim?.booted && <Tools id={id} source={source} run={tool} />}
      <div className="dv-screen">{src && <div className={`dv-frame${tilt ? ' tilt' : ''}`}><img className="dv-img" src={src} alt={t('Simulator screen')} draggable={false}
        onMouseDown={(e) => { drag.current = at(e) }}
        onMouseUp={(e) => { const a = drag.current, b = at(e); drag.current = null; if (!a) return; void (Math.hypot(a.x - b.x, a.y - b.y) > 0.03 ? input({ t: 'swipe', x: a.x, y: a.y, x2: b.x, y2: b.y }) : input({ t: 'tap', ...b })) }} />
        {overlay && ax.map((a, i) => <span key={i} className="dv-ax" title={`${a.type} ${a.label}`.trim()} style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` }} />)}</div>}</div>
    </div>
  )
}

function DeviceTab({ tab }: TabViewProps) { return <div className="dv-host" data-ref={tab.ref}><DeviceView /></div> }

/** The Bot's Details card, and the floating copy a Bot's device_open (or the Float button) brings up. */
export function DeviceLauncher({ agentId }: { agentId?: string }) {
  if (!agentId) return null
  return (
    <Button variant="ghost" className="pane-row" data-testid="bot-devices" aria-label={t('Open device panel')} title={t('Watch and drive an iOS Simulator beside your work. Needs Use devices in Settings > Serving. The Bot’s device tools need Agents can use devices and ask before they tap or type.')} onClick={() => openItem({ kind: 'device', ref: 'sim', botId: agentId, title: t('Simulator') }, { beside: true })}>
      <Icon name="phone" size={16} /><span className="grow">{t('Simulator')}</span><Icon name="chevron" size={14} />
    </Button>
  )
}

registerTabKind({ kind: 'device', icon: 'phone', title: (t) => t.title || 'Simulator', component: DeviceTab })
