import type { PluginInfo, RoutineTrigger } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { buildCron, FREQUENCIES, pluginEvents, WEEKDAYS, type Frequency } from '../lib/routines'
import { ErrorBanner } from '../pages/common'
import { Field } from '../ui'
import { triggerFields } from './triggerFields'

type Kind = 'schedule' | 'once' | 'webhook' | string // string: "<pluginId>|<event>"

const localInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** Owner-made routine. Optional: the common path is asking the Bot. Everything with a known set of values is a select. */
export function AddRoutine({ agentId, setting }: { agentId?: string; setting?: string }) {
  const { agents, crews } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [open, setOpen] = useState(false)
  const [bot, setBot] = useState(agentId ?? bots.find((a) => a.isMain)?.id ?? bots[0]?.id ?? '')
  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [reminderMode, setReminderMode] = useState(false)
  const [reminder, setReminder] = useState('')
  const [kind, setKind] = useState<Kind>('schedule')
  const [freq, setFreq] = useState<Frequency>('weekdays')
  const [time, setTime] = useState('09:00')
  const [dow, setDow] = useState('1')
  const [at, setAt] = useState(() => localInput(Date.now() + 3_600_000))
  const [key, setKey] = useState('')
  const [acct, setAcct] = useState('')
  const [until, setUntil] = useState(false)
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  useEffect(() => { if (open) api.plugins().then(setPlugins).catch(() => {}) }, [open])
  const events = useMemo(() => pluginEvents(plugins), [plugins])
  const ev = events.find((e) => e.value === kind)
  const TriggerField = triggerFields[kind]

  const trigger = (): RoutineTrigger => {
    if (kind === 'schedule') return { kind: 'cron', cron: buildCron(freq, time, dow) }
    if (kind === 'once') return { kind: 'once', at: new Date(at).getTime() }
    if (kind === 'webhook') return { kind: 'webhook' }
    const [pluginId, event] = kind.split('|') as [string, string]
    const k = TriggerField ? TriggerField.compose(key, acct) : key
    return { kind: 'plugin', pluginId, event, ...(k ? { key: k } : {}) }
  }
  const submit = async () => {
    setBusy(true); setErr(null)
    try {
      await api.createRoutine(reminderMode
        ? { agentId: bot, name: name.trim(), reminder: reminder.trim(), trigger: trigger() }
        : { agentId: bot, name: name.trim(), prompt: prompt.trim(), trigger: trigger(), until })
      setOpen(false); setName(''); setPrompt(''); setReminder(''); setUntil(false)
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  if (!open) return <div className="row add-routine-btn" data-setting={setting}><button className="btn sm" onClick={() => setOpen(true)}>Add routine</button></div>
  return (
    <form className="card stack add-routine" aria-label="Add routine" data-setting={setting} onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {!agentId && (
        <Field label="Bot or crew">{(id) => (
          <select id={id} value={bot} onChange={(e) => setBot(e.target.value)}>
            <optgroup label="Bots">{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
            {crews.crews.length > 0 && <optgroup label="Crews">{crews.crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
          </select>
        )}</Field>
      )}
      <Field label="Name">{(id) => <input id={id} className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Type">
        {(id) => (
          <select id={id} value={reminderMode ? 'reminder' : 'work'} onChange={(e) => {
            const r = e.target.value === 'reminder'
            setReminderMode(r)
            if (r && kind !== 'schedule' && kind !== 'once') { setKind('schedule'); setKey(''); setAcct('') }
          }}>
            <option value="work">Work</option>
            <option value="reminder">Reminder</option>
          </select>
        )}
      </Field>
      {reminderMode
        ? <Field label="Reminder message">{(id) => <input id={id} className="input" value={reminder} maxLength={500} required onChange={(e) => setReminder(e.target.value)} />}</Field>
        : <Field label="What should the Bot do?">{(id) => <textarea id={id} className="textarea" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />}</Field>}
      <Field label="When">
        {(id) => (
          <select id={id} value={kind} onChange={(e) => { setKind(e.target.value); setKey(''); setAcct('') }}>
            <option value="schedule">On a schedule</option>
            <option value="once">Once, at a set time</option>
            {!reminderMode && <option value="webhook">When a web link is called (webhook)</option>}
            {!reminderMode && events.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
          </select>
        )}
      </Field>
      {kind === 'schedule' && (
        <div className="row gap wrap">
          <Field label="Repeat">{(id) => <select id={id} value={freq} onChange={(e) => setFreq(e.target.value as Frequency)}>{FREQUENCIES.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select>}</Field>
          {freq === 'weekly' && <Field label="Day">{(id) => <select id={id} value={dow} onChange={(e) => setDow(e.target.value)}>{WEEKDAYS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select>}</Field>}
          <Field label={freq === 'hourly' ? 'Minute past the hour' : 'Time'}>{(id) => <input id={id} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
        </div>
      )}
      {kind === 'once' && <Field label="Date and time">{(id) => <input id={id} className="input" type="datetime-local" min={localInput(Date.now())} value={at} onChange={(e) => setAt(e.target.value)} />}</Field>}
      {kind === 'webhook' && <p className="hint">You get a secret URL on the routine after you add it. Turn on "Let other apps start routines" in Settings for it to work.</p>}
      {ev && ev.keys.length > 0 && (
        <Field label="Only for">{(id) => <select id={id} value={key} onChange={(e) => setKey(e.target.value)}><option value="">Anything</option>{ev.keys.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>}</Field>
      )}
      {TriggerField && <TriggerField value={acct} onChange={setAcct} />}
      {reminderMode
        ? <p className="hint">The Bot sends this exact message at that time. No model run.</p>
        : <>
            <label className="check"><input type="checkbox" checked={until} onChange={(e) => setUntil(e.target.checked)} /> Keep watching until done</label>
            <p className="hint">Runs are silent unless the Bot decides you should know.</p>
          </>}
      <div className="row gap">
        <button type="submit" className="btn primary" disabled={busy || !name.trim() || !(reminderMode ? reminder : prompt).trim() || !bot} aria-busy={busy}>Add</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  )
}
