import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { PluginInfo, RoutineTrigger } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { buildCron, FREQUENCIES, localInput, pluginEvents, routineBlocker, WEEKDAYS, type Frequency, type RoutinePrefill } from '../lib/routines'
import { ErrorBanner } from '../pages/common'
import { Banner, Field, Button, Checkbox, Select, Dialog } from '../ui'
import { triggerFields } from './triggerFields'
import { CodeTargetFields, codeBlocker, codeOf, EMPTY_CODE, type CodeForm } from '../plugins/routines/CodeTarget'
import { t } from '../../../shared/i18n'

type Kind = 'schedule' | 'once' | 'webhook' | string // string: "<pluginId>|<event>"

/** The button that opens the Add routine dialog (Bot editor's Routines tab, Details empty state). */
export function AddRoutine({ agentId, setting, variant, size = 'sm', className }: { agentId?: string; setting?: string; variant?: 'primary'; size?: 'sm' | 'md'; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className={`row add-routine-btn${className ? ` ${className}` : ''}`} data-setting={setting}><Button onClick={() => setOpen(true)} variant={variant} size={size}>{t('Add routine')}</Button></div>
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
  const [kind, setKind] = useState<Kind>(initial?.at === undefined ? 'schedule' : 'once')
  const [freq, setFreq] = useState<Frequency>(initial?.schedule?.freq ?? 'weekdays')
  const [time, setTime] = useState(initial?.schedule?.time ?? '09:00')
  const [dow, setDow] = useState(initial?.schedule?.dow ?? '1')
  const [at, setAt] = useState(() => localInput(initial?.at ?? Date.now() + 3_600_000))
  const [key, setKey] = useState('')
  const [acct, setAcct] = useState('')
  const [until, setUntil] = useState(false)
  const [code, setCode] = useState<CodeForm>(EMPTY_CODE)
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const botId = bots.some((a) => a.id === bot) ? bot : undefined // a crew has no app list of its own
  useEffect(() => {
    let dead = false
    api.plugins(botId).then((p) => { if (!dead) setPlugins(p) }).catch(() => {})
    return () => { dead = true }
  }, [botId])
  const turnOn = async (app: string, id: string) => { setErr(null); try { await api.setAppAgent(app, id, true); setPlugins(await api.plugins(id)) } catch (e) { setErr(e) } }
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

  const blocker = (!reminderMode && codeBlocker(code)) || routineBlocker({ name, text: reminderMode ? reminder : prompt, reminderMode, hasBot: !!bot, onceAt: kind === 'once' ? new Date(at).getTime() : undefined }) || (TriggerField?.missing?.(acct) ?? null)
  const ready = !blocker
  const promptOver = !reminderMode && !!prompt.trim() && !!blocker && blocker.includes('over the')
  return (
    <Dialog
      title={t('Add routine')} size="md" onClose={onClose}
      footer={<>
        {blocker && <span className="hint grow" id="add-routine-why" role="status">{blocker}</span>}
        <Button type="button" onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" form="add-routine-form" disabled={busy || !ready} aria-describedby={blocker ? 'add-routine-why' : undefined} loading={busy} variant="primary">{t('Save')}</Button>
      </>}
    >
    <form id="add-routine-form" className="stack gap-4 add-routine" aria-label={t('Add routine')} onSubmit={(e) => { e.preventDefault(); if (ready) void submit() }}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {!agentId && (
        <Field label={t('Bot or crew')}>{(id) => (
          <Select id={id} label={t('Bot or crew')} value={bot} onChange={setBot} options={[...bots.map((a) => ({ value: a.id, label: a.name, group: 'Bots' })), ...crews.crews.map((c) => ({ value: c.id, label: c.name, group: 'Crews' }))]} />
        )}</Field>
      )}
      <Field label={t('Name')}>{(id) => <input id={id} className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={t('Type')}>
        {(id) => (
          <Select id={id} label={t('Type')} value={reminderMode ? 'reminder' : 'work'} options={[{ value: 'work', label: t('Work') }, { value: 'reminder', label: t('Reminder') }]} onChange={(v) => {
            const r = v === 'reminder'
            setReminderMode(r)
            if (r && kind !== 'schedule' && kind !== 'once') { setKind('schedule'); setKey(''); setAcct('') }
          }} />
        )}
      </Field>
      {reminderMode
        ? <Field label={t('Reminder message')}>{(id) => <input id={id} className="input" value={reminder} maxLength={500} required onChange={(e) => setReminder(e.target.value)} />}</Field>
        : <Field label={t('What should the Bot do?')}>{(id) => <><textarea id={id} className="textarea" rows={3} value={prompt} aria-invalid={promptOver || undefined} onChange={(e) => setPrompt(e.target.value)} />{promptOver && <p className="error-text" role="alert">{blocker}</p>}</>}</Field>}
      <Field label={t('When')}>
        {(id) => (
          <Select id={id} label={t('When')} value={kind} onChange={(v) => { setKind(v); setKey(events.find((e) => e.value === v)?.keyDefault ?? ''); setAcct('') }} options={[
            { value: 'schedule', label: t('On a schedule') }, { value: 'once', label: t('Once, at a set time') },
            ...(reminderMode ? [] : [{ value: 'webhook', label: t('When a web link is called (webhook)') }, ...events.map((e) => ({ value: e.value, label: e.label }))]),
          ]} />
        )}
      </Field>
      {kind === 'schedule' && (
        <div className="row gap wrap">
          <Field label={t('Repeat')}>{(id) => <Select id={id} label={t('Repeat')} value={freq} onChange={(v) => setFreq(v as Frequency)} options={FREQUENCIES} />}</Field>
          {freq === 'weekly' && <Field label={t('Day')}>{(id) => <Select id={id} label={t('Day')} value={dow} onChange={setDow} options={WEEKDAYS} />}</Field>}
          <Field label={freq === 'hourly' ? t('Minute past the hour') : t('Time')}>{(id) => <input id={id} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
        </div>
      )}
      {kind === 'once' && <Field label={t('Date and time')}>{(id) => <input id={id} className="input" type="datetime-local" min={localInput(Date.now())} value={at} onChange={(e) => setAt(e.target.value)} />}</Field>}
      {kind === 'webhook' && <p className="hint">{t('You get a secret URL on the routine after you add it. Turn on "Let other apps start routines" in {advanced} for it to work.', { advanced: SETTINGS_PATHS.advanced })}</p>}
      {ev?.state === 'needs_connection' && <Banner kind="warn">{t('{app} is not connected, so this will not run yet. Connect it on the Apps page.', { app: ev.app })}</Banner>}
      {ev?.state === 'available' && botId && <Banner kind="warn" onRetry={() => void turnOn(kind.split('|')[0]!, botId)} retryLabel={t('Turn on')}>{t('{app} is off for this Bot, so this will not run until you turn it on.', { app: ev.app })}</Banner>}
      {ev && ev.keys.length > 0 && (
        <Field label={ev.keyLabel ?? t('Only for')}>{(id) => <Select id={id} label={ev.keyLabel ?? t('Only for')} value={key} onChange={setKey} options={[...(ev.keyDefault === undefined ? [{ value: '', label: t('Anything') }] : []), ...ev.keys.map((k) => ({ value: k.value, label: k.label }))]} />}</Field>
      )}
      {TriggerField && <TriggerField value={acct} onChange={setAcct} />}
      {reminderMode
        ? <p className="hint">{t('The Bot sends this exact message at that time. No model run.')}</p>
        : <>
            <CodeTargetFields value={code} onChange={setCode} bot={!!botId} />
            <Checkbox checked={until} onChange={(v) => setUntil(v)} label={t('Keep watching until done')} />
            <p className="hint">{t('Runs are silent unless the Bot decides you should know.')}</p>
          </>}
    </form>
    </Dialog>
  )
}
