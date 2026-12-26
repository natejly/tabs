import './hostpressure.css'
import type { HeavyAgent, MachinePressure } from '@boathouse/protocol'
import { api } from '../api'
import { codeApi } from '../plugins/claude-code/api'
import { notifyError } from '../context'
import { useEffect, useRef, useState } from 'react'
import { askConfirm, Button, MenuTrigger, Popover, Tip, type MenuEntry } from '../ui'
import { issueKey, useHostPressure, visibleMachines, type HideFor } from '../lib/hostPressure'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'

const HIDES: { how: HideFor; label: string }[] = [{ how: 'clears', get label() { return t('Hide until it clears') } }, { how: 'hour', get label() { return t('Hide for an hour') } }, { how: 'tomorrow', get label() { return t('Hide until tomorrow') } }]
const mb = (n: number): string => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n} MB`)

async function forceStop(a: HeavyAgent, refresh: () => void): Promise<void> {
  const ok = await askConfirm({ title: `Force stop "${a.title || 'this session'}"?`, body: 'The session ends now and its processes are killed. Unsaved work in its checkout stays on disk.', confirmLabel: t('Force stop'), danger: true })
  if (!ok) return
  try { await api.forceStopSession(a.sessionId) } catch (e) { notifyError(e) }
  refresh()
}

/** The heaviest coding sessions of a computer in trouble, each with Force stop. */
export function HeavyList({ m, refresh }: { m: MachinePressure; refresh: () => void }) {
  if (!m.heaviest.length) return null
  return (
    <ul className="hp-list" aria-label={`Heaviest sessions on ${m.label}`}>
      {m.heaviest.slice(0, 3).map((a) => (
        <li key={a.sessionId} className="hp-agent" data-testid="hp-agent">
          <span className="hp-name truncate" title={a.title}>{a.title || t('Session')}</span>
          <span className="hp-use tnum">{t('{v0} · {cpu}% CPU', { v0: mb(a.rssMb), cpu: a.cpu })}</span>
          <Button size="sm" variant="ghost" aria-label={`Force stop ${a.title}`} onClick={() => void forceStop(a, refresh)}>{t('Force stop')}</Button>
        </li>
      ))}
    </ul>
  )
}

const makeMenu = (m: MachinePressure, hide: (m: MachinePressure, how: HideFor) => void): MenuEntry[] => HIDES.map((h) => ({ label: h.label, onSelect: () => hide(m, h.how) }))

/** Where new sessions could go instead: the computers with room, one click to make one the default. */
function Roomy({ rooms, refresh }: { rooms: { machineId: string; label: string }[]; refresh: () => void }) {
  if (!rooms.length) return null
  return (
    <p className="hp-room">{t('Room on')} {rooms.slice(0, 2).map((r, i) => (
      <span key={r.machineId}>{i ? ', ' : ''}<Button size="sm" variant="ghost" onClick={() => void codeApi.setMachine(r.machineId).then(refresh).catch(notifyError)}>{t('start new sessions on {label}', { label: r.label })}</Button></span>
    ))}</p>
  )
}

/** The full words of a notice, one line per computer: the accessible name and tooltip of the rail tile. */
export const pressureText = (machines: MachinePressure[]): string => machines.map((m) => `${machines.length > 1 && !m.local ? `${m.label}: ` : ''}${m.issues.map((i) => i.label).join(' · ')}`).join('. ')

/**
 * The sidebar notice: "Low on memory", "Almost out of disk space", "Machine overloaded", "Disk I/O waits", per computer.
 * The rail is an icon column, so it is one rail-sized status tile (a warning glyph in the severity colour). Its tooltip and accessible name carry the full text;
 * a click or Enter opens the cards (with the Hide menu and Force stop) in a popover beside it.
 */
export function HostPressureNotice() {
  const { data, hidden, hide, refresh } = useHostPressure()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const shown = data ? visibleMachines(data.machines, hidden) : []
  useEffect(() => { if (open && !shown.length) setOpen(false) }, [open, shown.length])
  if (!data || !shown.length) return null
  const text = pressureText(shown)
  const bad = shown.some((m) => m.issues.some((i) => i.level === 'critical'))
  return (
    <div className="hp-rail" role="status" data-testid="host-pressure">
      <Tip label={text} side="right">
        <button ref={btn} type="button" className={`rail-tile hp-tile ${bad ? 'bad' : 'warn'}`} data-nav-item="" data-id="host-pressure" aria-label={text} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon name="warn" size={20} />
        </button>
      </Tip>
      {open && <Popover anchor={btn} onClose={() => setOpen(false)} side="right" align="end" offset={10} role="dialog" label={text} className="hp-panel"><div className="hp">{cards(shown, data, hide, refresh)}</div></Popover>}
    </div>
  )
}

function cards(shown: MachinePressure[], data: NonNullable<ReturnType<typeof useHostPressure>['data']>, hide: (m: MachinePressure, how: HideFor) => void, refresh: () => void) {
  return (
    <>
      {shown.map((m) => (
        <section key={issueKey(m)} className={`hp-card ${m.issues.some((i) => i.level === 'critical') ? 'bad' : 'warn'}`} aria-label={`${m.label}: ${m.issues.map((i) => i.label).join(', ')}`}>
          <div className="hp-head">
            <Icon name="warn" size={14} />
            <span className="hp-title truncate">{m.issues.map((i) => i.label).join(' · ')}</span>
            <MenuTrigger label={t('Hide')} items={makeMenu(m, hide)}>{(p) => <Button {...p} size="sm" variant="ghost" aria-label={t('Hide this notice')}><Icon name="moreH" size={14} /></Button>}</MenuTrigger>
          </div>
          {data.machines.length > 1 && <p className="hp-where truncate">{m.local ? t('This computer') : m.label}</p>}
          <HeavyList m={m} refresh={refresh} />
          {m.local && <Roomy rooms={data.roomy} refresh={refresh} />}
        </section>
      ))}
    </>
  )
}

/** Session ids that are among the heaviest on a computer in trouble: their rows carry a warning icon. */
export function useHeavySessions(): Set<string> {
  const { data } = useHostPressure()
  return new Set((data?.machines ?? []).filter((m) => m.issues.length).flatMap((m) => m.heaviest.map((a) => a.sessionId)))
}

/** The Details panel row: this session's computer, how loaded it is, and the heaviest sessions on it. */
export function MachineLoad({ machineId, sessionId, only }: { machineId?: string; sessionId: string; only?: 'issues' | 'ok' }) {
  const { data, refresh } = useHostPressure()
  const m = data?.machines.find((x) => (machineId ? x.machineId === machineId : x.local))
  if (!m || (only && (only === 'issues') !== m.issues.length > 0)) return null
  const heavy = m.heaviest.some((a) => a.sessionId === sessionId)
  return (
    <div className={`hp-detail${only === 'issues' ? ' dp-sec' : ''}`} data-testid="dp-machine-load">
      <div className="hp-detail-row">
        <Icon name={m.issues.length ? 'warn' : 'activity'} size={14} />
        <span className="hp-title truncate">{m.issues.length ? m.issues.map((i) => i.label).join(' · ') : t('Machine load is fine')}</span>
        {heavy && m.issues.length > 0 && <span className="badge warn">{t('heavy')}</span>}
      </div>
      <p className="hp-stats tnum">{t('{memFreePct}% memory free · {diskFreeGb} GB disk free · load {cpuLoad}/core', { memFreePct: m.memFreePct, diskFreeGb: m.diskFreeGb, cpuLoad: m.cpuLoad })}</p>
      {m.issues.length > 0 && <HeavyList m={m} refresh={refresh} />}
    </div>
  )
}
