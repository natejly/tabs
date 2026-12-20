import './hostpressure.css'
import type { HeavyAgent, MachinePressure } from '@boathouse/protocol'
import { api } from '../api'
import { codeApi } from '../plugins/claude-code/api'
import { notifyError } from '../context'
import { askConfirm, Button, MenuTrigger, type MenuEntry } from '../ui'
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

/** The sidebar notice (a pill on a narrow window): "Low on memory", "Almost out of disk space", "Machine overloaded", "Disk I/O waits", per computer. */
export function HostPressureNotice() {
  const { data, hidden, hide, refresh } = useHostPressure()
  const shown = data ? visibleMachines(data.machines, hidden) : []
  if (!data || !shown.length) return null
  return (
    <div className="hp" role="status" data-testid="host-pressure">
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
    </div>
  )
}

/** Session ids that are among the heaviest on a computer in trouble: their rows carry a warning icon. */
export function useHeavySessions(): Set<string> {
  const { data } = useHostPressure()
  return new Set((data?.machines ?? []).filter((m) => m.issues.length).flatMap((m) => m.heaviest.map((a) => a.sessionId)))
}

/** The Details panel row: this session's computer, how loaded it is, and the heaviest sessions on it. */
export function MachineLoad({ machineId, sessionId }: { machineId?: string; sessionId: string }) {
  const { data, refresh } = useHostPressure()
  const m = data?.machines.find((x) => (machineId ? x.machineId === machineId : x.local))
  if (!m) return null
  const heavy = m.heaviest.some((a) => a.sessionId === sessionId)
  return (
    <div className="hp-detail" data-testid="dp-machine-load">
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
