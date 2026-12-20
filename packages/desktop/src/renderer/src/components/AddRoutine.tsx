import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { PluginInfo, RoutineTrigger } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { buildCron, FREQUENCIES, localInput, pluginEvents, routineBlocker, WEEKDAYS, type Frequency, type RoutinePrefill } from '../lib/routines'
import { ErrorBanner } from '../pages/common'
import { Field, Button, Checkbox, Select, Dialog } from '../ui'
import { triggerFields } from './triggerFields'
import { CodeTargetFields, codeBlocker, codeOf, EMPTY_CODE, type CodeForm } from '../plugins/routines/CodeTarget'

type Kind = 'schedule' | 'once' | 'webhook' | string // string: "<pluginId>|<event>"

/** The button that opens the Add routine dialog (Bot editor's Routines tab, Details empty state). */
export function AddRoutine({ agentId, setting, variant, size = 'sm', className }: { agentId?: string; setting?: string; variant?: 'primary'; size?: 'sm' | 'md'; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className={`row add-routine-btn${className ? ` ${className}` : ''}`} data-setting={setting}><Button onClick={() => setOpen(true)} variant={variant} size={size}>Add routine</Button></div>
      {open && <AddRoutineDialog agentId={agentId} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Owner-made routine, in its own small dialog with its own Save and Cancel (never the Bot editor's). Optional: the common path is asking the Bot. Everything with a known set of values is a select. */
export function AddRoutineDialog({ agentId, onClose, initial, onSaved }: { agentId?: string; onClose: () => void; /** Fields to start with (a Bot's suggestion); the owner can still change them. */ initial?: RoutinePrefill; onSaved?: () => void }) {
  const { agents, crews } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [bot, setBot] = useState(agentId ?? bots.find((a) => a.isMain)?.id ?? bots[0]?.id ?? '')
  const [name, setName] = useState(initial?.name ?? '')
  const [prompt, setPrompt] = useState(initial?.prompt ?? '')
  const [reminderMode, setReminderMode] = useState(false)
  const [reminder, setReminder] = useState('')
  const [kind, setKind] = useState<Kind>('schedule')
  const [freq, setFreq] = useState<Frequency>(initial?.schedule?.freq ?? 'weekdays')
  const [time, setTime] = useState(initial?.schedule?.time ?? '09:00')
  const [dow, setDow] = useState(initial?.schedule?.dow ?? '1')
  const [at, setAt] = useState(() => localInput(Date.now() + 3_600_000))
  const [key, setKey] = useState('')
  const [acct, setAcct] = useState('')
  const [until, setUntil] = useState(false)
  const [code, setCode] = useState<CodeForm>(EMPTY_CODE)
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  useEffect(() => { api.plugins().then(setPlugins).catch(() => {}) }, [])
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
        : { agentId: bot, name: name.trim(), prompt: prompt.trim(), trigger: trigger(), until, ...(codeOf(code) ? { code: codeOf(code)! } : {}), ...(code.gate.trim() ? { gate: code.gate.trim() } : {}) })
      onSaved?.()
      onClose()
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  const blocker = (!reminderMode && codeBlocker(code)) || routineBlocker({ name, text: reminderMode ? reminder : prompt, reminderMode, hasBot: !!bot, onceAt: kind === 'once' ? new Date(at).getTime() : undefined })
  const ready = !blocker
  const promptOver = !reminderMode && !!prompt.trim() && !!blocker && blocker.includes('over the')
  return (
    <Dialog
      title="Add routine" size="md" onClose={onClose}
      footer={<>
        {blocker && <span className="hint grow" id="add-routine-why" role="status">{blocker}</span>}
        <Button type="button" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="add-routine-form" disabled={busy || !ready} aria-describedby={blocker ? 'add-routine-why' : undefined} loading={busy} variant="primary">Save</Button>
      </>}
    >
    <form id="add-routine-form" className="stack add-routine" aria-label="Add routine" onSubmit={(e) => { e.preventDefault(); if (ready) void submit() }}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {!agentId && (
        <Field label="Bot or crew">{(id) => (
          <Select id={id} label="Bot or crew" value={bot} onChange={setBot} options={[...bots.map((a) => ({ value: a.id, label: a.name, group: 'Bots' })), ...crews.crews.map((c) => ({ value: c.id, label: c.name, group: 'Crews' }))]} />
        )}</Field>
      )}
      <Field label="Name">{(id) => <input id={id} className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Type">
        {(id) => (
          <Select id={id} label="Type" value={reminderMode ? 'reminder' : 'work'} options={[{ value: 'work', label: 'Work' }, { value: 'reminder', label: 'Reminder' }]} onChange={(v) => {
            const r = v === 'reminder'
            setReminderMode(r)
            if (r && kind !== 'schedule' && kind !== 'once') { setKind('schedule'); setKey(''); setAcct('') }
          }} />
        )}
      </Field>
      {reminderMode
        ? <Field label="Reminder message">{(id) => <input id={id} className="input" value={reminder} maxLength={500} required onChange={(e) => setReminder(e.target.value)} />}</Field>
        : <Field label="What should the Bot do?">{(id) => <><textarea id={id} className="textarea" rows={3} value={prompt} aria-invalid={promptOver || undefined} onChange={(e) => setPrompt(e.target.value)} />{promptOver && <p className="error-text" role="alert">{blocker}</p>}</>}</Field>}
      <Field label="When">
        {(id) => (
          <Select id={id} label="When" value={kind} onChange={(v) => { setKind(v); setKey(''); setAcct('') }} options={[
            { value: 'schedule', label: 'On a schedule' }, { value: 'once', label: 'Once, at a set time' },
            ...(reminderMode ? [] : [{ value: 'webhook', label: 'When a web link is called (webhook)' }, ...events.map((e) => ({ value: e.value, label: e.label }))]),
          ]} />
        )}
      </Field>
      {kind === 'schedule' && (
        <div className="row gap wrap">
          <Field label="Repeat">{(id) => <Select id={id} label="Repeat" value={freq} onChange={(v) => setFreq(v as Frequency)} options={FREQUENCIES} />}</Field>
          {freq === 'weekly' && <Field label="Day">{(id) => <Select id={id} label="Day" value={dow} onChange={setDow} options={WEEKDAYS} />}</Field>}
          <Field label={freq === 'hourly' ? 'Minute past the hour' : 'Time'}>{(id) => <input id={id} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
        </div>
      )}
      {kind === 'once' && <Field label="Date and time">{(id) => <input id={id} className="input" type="datetime-local" min={localInput(Date.now())} value={at} onChange={(e) => setAt(e.target.value)} />}</Field>}
      {kind === 'webhook' && <p className="hint">You get a secret URL on the routine after you add it. Turn on "Let other apps start routines" in {SETTINGS_PATHS.advanced} for it to work.</p>}
      {ev && ev.keys.length > 0 && (
        <Field label="Only for">{(id) => <Select id={id} label="Only for" value={key} onChange={setKey} options={[{ value: '', label: 'Anything' }, ...ev.keys.map((k) => ({ value: k.value, label: k.label }))]} />}</Field>
      )}
      {TriggerField && <TriggerField value={acct} onChange={setAcct} />}
      {reminderMode
        ? <p className="hint">The Bot sends this exact message at that time. No model run.</p>
        : <>
            <CodeTargetFields value={code} onChange={setCode} bot={bots.some((a) => a.id === bot)} />
            <Checkbox checked={until} onChange={(v) => setUntil(v)} label="Keep watching until done" />
            <p className="hint">Runs are silent unless the Bot decides you should know.</p>
          </>}
    </form>
    </Dialog>
  )
}
