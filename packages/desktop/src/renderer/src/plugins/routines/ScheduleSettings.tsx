import { useCallback, useEffect, useState } from 'react'
import { req } from '../../api'
import { useApp } from '../../context'
import { MORNING_OFF, morningValue, withMorningChoice } from '../../lib/briefing'
import { PLAIN } from '../../lib/plain'
import { ErrorBanner, Sec, type Save } from '../../pages/common'
import { SettingRow, Tag } from '../../pages/settingRow'
import { Switch } from '../../ui'
import { SchemaSettings } from '../SchemaSettings'

const QUARTER_HOURS = Array.from({ length: 96 }, (_, i) => `${String(i >> 2).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`)
const clock = (t: string) => new Date(2000, 0, 1, +t.slice(0, 2), +t.slice(3)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** Morning note time. Off, or a time; changing the time while on leaves it on. */
export function MorningNote() {
  type Cfg = { agentId: string | null; morning: { enabled: boolean; time: string; weekdaysOnly: boolean; notify: boolean; sections: Record<string, boolean> }; meetings: { enabled: boolean; leadMinutes: number; notify: boolean; related: boolean } }
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { setErr(null); req<Cfg>('GET', '/api/briefings/config').then(setCfg).catch(setErr) }, [])
  useEffect(() => { load() }, [load])
  if (!cfg) return <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
  const saveChoice = (choice: string) => {
    const prev = cfg
    const next = withMorningChoice(cfg, choice)
    setCfg(next); setErr(null)
    req<Cfg>('PUT', '/api/briefings/config', next).then(setCfg).catch((e) => { setCfg(prev); setErr(e) })
  }
  const times = QUARTER_HOURS.includes(cfg.morning.time) ? QUARTER_HOURS : [cfg.morning.time, ...QUARTER_HOURS]
  return (
    <>
      <ErrorBanner error={err} onRetry={() => saveChoice(morningValue(cfg.morning))} onDismiss={() => setErr(null)} />
      <SettingRow setting="routines.morning" label={PLAIN.morningLabel} desc={PLAIN.morningHint}>
        {(id) => (
          <select id={id} aria-label={PLAIN.morningLabel} value={morningValue(cfg.morning)} onChange={(e) => saveChoice(e.target.value)}>
            <option value={MORNING_OFF}>Off</option>
            {times.map((t) => <option key={t} value={t}>{clock(t)}</option>)}
          </select>
        )}
      </SettingRow>
    </>
  )
}

const CHECK_HOURS = [1, 2, 3, 4, 6, 12]

/** Background check-ins that leave a note in the Inbox.  */
export function ProactiveCheckins({ saveSettings }: { saveSettings: Save }) {
  type Cfg = { enabled: boolean; everyHours: number; idleCheckin: boolean }
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [ran, setRan] = useState<string | null>(null)
  const load = useCallback(() => { setErr(null); req<Cfg>('GET', '/api/proactive/config').then(setCfg).catch(setErr) }, [])
  useEffect(() => { load() }, [load])
  if (!cfg) return <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
  const save = (next: Cfg) => {
    const prev = cfg
    setCfg(next); setErr(null)
    req<Cfg>('PUT', '/api/proactive/config', next).then(setCfg).catch((e) => { setCfg(prev); setErr(e) })
  }
  const run = () => { setRan('Checking…'); req<{ published: number }>('POST', '/api/proactive/sweep').then((r) => setRan(r.published ? `Added ${r.published} to your Inbox` : 'Nothing new')).catch((e) => { setRan(null); setErr(e) }) }
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <SettingRow setting="routines.proactive" label="Proactive check-ins" desc="Now and then your Bot looks at your mail, calendar and tasks and leaves a note in the Inbox when something needs you. It never sends or books anything.">
        <Switch checked={cfg.enabled} label="Proactive check-ins" onChange={(enabled) => save({ ...cfg, enabled })} />
      </SettingRow>
      <SettingRow setting="routines.proactive-every" label="Check every" desc="How often it looks.">
        {(id) => (
          <select id={id} aria-label="Check every" value={cfg.everyHours} disabled={!cfg.enabled} onChange={(e) => save({ ...cfg, everyHours: Number(e.target.value) })}>
            {(CHECK_HOURS.includes(cfg.everyHours) ? CHECK_HOURS : [cfg.everyHours, ...CHECK_HOURS]).map((h) => <option key={h} value={h}>{h === 1 ? '1 hour' : `${h} hours`}</option>)}
          </select>
        )}
      </SettingRow>
      {cfg.enabled && <Tag setting="routines.proactive-schema"><SchemaSettings id="proactive" save={saveSettings} /></Tag>}
      <SettingRow setting="routines.run-now" label="Run a check now" desc={ran ?? 'Runs one check immediately.'}>
        <button className="btn" disabled={!cfg.enabled || ran === 'Checking…'} onClick={run}>Run now</button>
      </SettingRow>
    </>
  )
}

/** Heartbeat, active hours and the digest are per Bot, so each row opens that Bot's editor on its Proactivity tab. */
function BotSchedules() {
  const { agents, setEditor } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot' && !a.archived)
  return (
    <Sec title="Each Bot's schedule">
      <Tag setting="routines.bot-schedules">
      <p className="hint">Heartbeat, active hours and daily digest are set per Bot.</p>
      {bots.length === 0 && <span className="hint">No Bots yet.</span>}
      {bots.map((a) => (
        <SettingRow key={a.id} label={a.name}>
          <button type="button" className="btn sm" aria-label={`Edit ${a.name}'s schedule`} onClick={() => setEditor({ agent: a, tab: 'proactivity' })}>Edit schedule</button>
        </SettingRow>
      ))}
      </Tag>
    </Sec>
  )
}

export function ScheduleSettings({ save }: { save: Save }) {
  return (
    <>
      <Sec title="Schedule">
        <MorningNote />
        <ProactiveCheckins saveSettings={save} />
      </Sec>
      <BotSchedules />
    </>
  )
}
