import type { AppRow } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { errText, req } from '../../api'
import { useApp } from '../../context'
import { ErrorBanner, Sec as CSec } from '../../pages/common'
import { Field, Switch } from '../../ui'

const SECTIONS = { calendar: 'Calendar', email: 'Email', tasks: 'Tasks', routines: 'Routines', inbox: 'Agent inbox' } as const
type Sections = Record<keyof typeof SECTIONS, boolean>
interface Config {
  agentId: string | null
  morning: { enabled: boolean; time: string; weekdaysOnly: boolean; notify: boolean; sections: Sections }
  meetings: { enabled: boolean; leadMinutes: number; notify: boolean; related: boolean }
}
const TIMES = Array.from({ length: 96 }, (_, i) => `${String(i >> 2).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`)
const LEADS = [5, 10, 15, 30]
const label12 = (t: string) => new Date(2000, 0, 1, +t.slice(0, 2), +t.slice(3)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

function Toggle({ title, checked, onChange }: { title: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <div className="row gap-3">
      <span className="grow item-title">{title}</span>
      <Switch checked={checked} label={title} onChange={onChange} />
    </div>
  )
}

function Preview({ kind }: { kind: 'morning' | 'meeting' }) {
  const [text, setText] = useState<string | null | undefined>(undefined) // undefined = not previewed yet, null = previewed, nothing to show
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async () => {
    setBusy(true); setErr(null)
    try { setText((await req<{ text: string | null }>('POST', '/api/briefings/preview', { kind })).text) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="stack">
      <span className="row"><button className="btn sm" disabled={busy} aria-busy={busy} onClick={run}>Preview</button></span>
      {err && <span className="error-text" role="alert">{err}</span>}
      {text !== undefined && (text?.trim() ? <div className="card pre-wrap">{text}</div> : <p className="hint">Nothing to show right now.</p>)}
    </div>
  )
}

const Sec = ({ title, off, children, setting }: { title: string; off?: boolean; children: ReactNode; setting?: string }) => (
  <CSec title={title} setting={setting}>
    {off && <p className="hint">Off. Nothing is sent until you turn this on.</p>}
    {children}
  </CSec>
)

/** Needs no plugin row: Briefings is hidden from the Apps list (no card, so no row to hand it), and Notifications mounts it directly. */
export function BriefingsView({ setting }: { setting?: string; plugin?: AppRow; onChanged?(): void }) {
  const { agents } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [cfg, setCfg] = useState<Config | null>(null)
  const [err, setErr] = useState<unknown>(null)
  useEffect(() => { req<Config>('GET', '/api/briefings/config').then(setCfg).catch(setErr) }, [])
  if (!cfg) return <ErrorBanner error={err} onDismiss={() => setErr(null)} />
  const save = async (next: Config) => {
    const prev = cfg
    setCfg(next); setErr(null)
    try { setCfg(await req<Config>('PUT', '/api/briefings/config', next)) } catch (e) { setCfg(prev); setErr(e) }
  }
  const { morning: m, meetings: t } = cfg
  const setM = (p: Partial<Config['morning']>) => save({ ...cfg, morning: { ...m, ...p } })
  const setT = (p: Partial<Config['meetings']>) => save({ ...cfg, meetings: { ...t, ...p } })
  const bot = cfg.agentId ?? bots.find((a) => a.isMain)?.id ?? ''
  return (
    <>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <Sec title="Bot" setting={setting}>
        <Field label="Post briefings in">{(id) => (
          <select id={id} value={bot} onChange={(e) => save({ ...cfg, agentId: bots.find((a) => a.id === e.target.value)?.isMain ? null : e.target.value })}>
            {bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}</Field>
      </Sec>
      <Sec title="Morning briefing" off={!m.enabled}>
        <Toggle title="Send a morning briefing" checked={m.enabled} onChange={(v) => setM({ enabled: v })} />
        {m.enabled && (
          <>
            <Field label="Time">{(id) => (
              <select id={id} value={m.time} onChange={(e) => setM({ time: e.target.value })}>
                {(TIMES.includes(m.time) ? TIMES : [m.time, ...TIMES]).map((x) => <option key={x} value={x}>{label12(x)}</option>)}
              </select>
            )}</Field>
            <Toggle title="Weekdays only" checked={m.weekdaysOnly} onChange={(v) => setM({ weekdaysOnly: v })} />
            <div className="field">
              <span className="item-title">Include</span>
              <div className="row gap wrap">
                {(Object.keys(SECTIONS) as (keyof Sections)[]).map((k) => (
                  <label key={k} className="row gap"><input type="checkbox" checked={m.sections[k]} onChange={(e) => setM({ sections: { ...m.sections, [k]: e.target.checked } })} />{SECTIONS[k]}</label>
                ))}
              </div>
            </div>
            <Toggle title="Also buzz my phone" checked={m.notify} onChange={(v) => setM({ notify: v })} />
          </>
        )}
        <Preview kind="morning" />
      </Sec>
      <Sec title="Before meetings" off={!t.enabled}>
        <Toggle title="Send a card before meetings" checked={t.enabled} onChange={(v) => setT({ enabled: v })} />
        {t.enabled && (
          <>
            <Field label="Lead time">{(id) => (
              <select id={id} value={t.leadMinutes} onChange={(e) => setT({ leadMinutes: Number(e.target.value) })}>
                {(LEADS.includes(t.leadMinutes) ? LEADS : [t.leadMinutes, ...LEADS]).map((x) => <option key={x} value={x}>{x} minutes before</option>)}
              </select>
            )}</Field>
            <Toggle title="Show related notes" checked={t.related} onChange={(v) => setT({ related: v })} />
            <Toggle title="Also buzz my phone" checked={t.notify} onChange={(v) => setT({ notify: v })} />
          </>
        )}
        <Preview kind="meeting" />
      </Sec>
    </>
  )
}
