import { plainRoutineText } from '../../lib/routineText'
import type { Routine } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../../api'
import { buildCron, FREQUENCIES, lastText, localInput, nextText, parseCron, routineSubtitle, WEEKDAYS, type Frequency } from '../../lib/routines'
import { Field, Switch, Tip, Button, Select, Spinner } from '../../ui'
import { useRunningRoutines } from './runNow'
import { Icon } from '../../components/icons'
import { useApp } from '../../context'
import { CodeTargetFields, codeBlocker, codeFormOf, codeOf, type CodeForm } from './CodeTarget'
import { t } from '../../../../shared/i18n'

/** One routine as its own card: title + toggle, schedule, next/last, a 2-line prompt preview, a footer of actions. Shared by every routines list. */
export function RoutineCard({ routine: r, now, agentName, editing, onEdit, onEditDone, onOpen, onRun, onDelete, onToggle, onError, onContextMenu, onMore, children }: {
  routine: Routine
  now: number
  agentName?: string
  /** Edit form open. The list owns it so the ⋯ menu (narrow lists) and the Edit button (Routines page) open the same form. */
  editing: boolean
  onEdit: () => void
  onEditDone: () => void
  /** Clicking the card body; omit when there is nowhere to go. */
  onOpen?: () => void
  onRun: () => void
  onDelete: () => void
  onToggle: () => void
  onError: (e: unknown) => void
  onContextMenu?: (e: React.MouseEvent) => void
  /** Narrow lists (the details pane): Run and Delete fold into one ⋯ menu the caller opens at the button. */
  onMore?: (at: { x: number; y: number }) => void
  children?: ReactNode
}) {
  const { devMode } = useApp()
  const runningNow = useRunningRoutines().has(r.id)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(r.name)
  const [text, setText] = useState(r.reminder ?? r.prompt)
  const once = r.trigger.kind === 'once' ? r.trigger.at : null
  const isHook = r.trigger.kind === 'webhook'
  const cronShape = r.trigger.kind === 'cron' ? parseCron(r.trigger.cron) : null // null: not a shape the picker makes, so the schedule is left alone
  const [codeForm, setCodeForm] = useState<CodeForm>(() => codeFormOf(r))
  const [hookSched, setHookSched] = useState(false) // a webhook routine can be switched to a schedule
  const sched = cronShape ?? (isHook && hookSched ? { freq: 'daily' as Frequency, time: '09:00', dow: '1' } : null)
  const [at, setAt] = useState(once ? localInput(once) : '')
  const nameRef = useRef<HTMLInputElement>(null)
  const [freq, setFreq] = useState<Frequency>(sched?.freq ?? 'daily')
  const [time, setTime] = useState(sched?.time ?? '09:00')
  const [dow, setDow] = useState(sched?.dow ?? '1')
  useEffect(() => { if (editing) { setName(r.name); setText(r.reminder ?? r.prompt); setFreq(cronShape?.freq ?? 'daily'); setTime(cronShape?.time ?? '09:00'); setDow(cronShape?.dow ?? '1'); setAt(once ? localInput(once) : ''); setHookSched(false); setCodeForm(codeFormOf(r)); nameRef.current?.focus() } }, [editing]) // eslint-disable-line react-hooks/exhaustive-deps -- the form takes focus when it opens (from the detail dialog too)
  const atMs = at ? new Date(at).getTime() : NaN
  const pastTime = once !== null && !(atMs > Date.now()) && atMs !== once // an unchanged time that already passed is left alone
  const body = r.reminder ?? r.prompt
  const next = r.state === 'active' && !r.needs && r.nextRunAt ? nextText(r, now) : r.state === 'active' ? 'On event' : nextText(r, now)
  const codeChanged = JSON.stringify(codeOf(codeForm, r.code)) !== JSON.stringify(r.code ?? null)
  const codeWhy = codeBlocker(codeForm)
  const save = () => {
    const base = r.reminder ?? r.prompt
    const cron = sched ? buildCron(freq, time, dow) : undefined
    const cronChanged = cron !== undefined && (isHook || (r.trigger.kind === 'cron' && cron !== r.trigger.cron))
    return api.updateRoutine(r.id, {
      ...(name.trim() !== r.name ? { name: name.trim() } : {}),
      ...(text.trim() !== base ? (r.reminder ? { reminder: text.trim() } : { prompt: text.trim() }) : {}),
      ...(cronChanged ? { cron } : {}),
      ...(codeChanged ? { code: codeOf(codeForm, r.code) } : {}),
      ...(codeForm.gate.trim() !== (r.gate ?? '') ? { gate: codeForm.gate.trim() || null } : {}),
      ...(once !== null && Number.isFinite(atMs) && atMs !== once ? { at: atMs } : {}),
    }).then(onEditDone).catch(onError)
  }
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <li
      id={`routine-${r.id}`}
      className={`routine-item${r.state !== 'active' ? ' dim' : ''}`}
      onContextMenu={onContextMenu}
    >
      <div className="routine-top">
        {onOpen
          ? <Button variant="ghost" size="sm" className="routine-title routine-link" title={r.name} onClick={onOpen}><span className="truncate">{r.name}</span></Button>
          : <span className="routine-title item-title truncate" title={r.name}>{r.name}</span>}
        {r.state !== 'done' && <span><Switch checked={r.state === 'active'} label={`${r.state === 'active' ? 'Pause' : 'Resume'} ${r.name}`} onChange={onToggle} /></span>}
      </div>
      {runningNow && <div className="routine-running row gap" role="status"><Spinner label={t('Running')} /> {t('Running…')}</div>}
      {devMode ? (
        <>
          <div className="hint truncate">{routineSubtitle(r)}{agentName ? ` · ${agentName}` : ''}</div>
          <div className="hint truncate">{next} · {lastText(r, now)}</div>
        </>
      ) : (
        <>
          {r.reminder && <div className="hint truncate">{t('Reminder: {reminder}', { reminder: r.reminder })}</div>}
          <div className="hint truncate">{routineSubtitle(r)}{agentName ? ` · ${agentName}` : ''}{r.state === 'active' && r.nextRunAt ? ` · next ${next}` : ''}</div>
        </>
      )}
      {editing ? (
        <form className="stack gap-4" onClick={stop} onSubmit={(e) => { e.preventDefault(); void save() }}>
          <Field label={t('Name')}>{(id) => <input id={id} ref={nameRef} className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />}</Field>
          {r.reminder
            ? <Field label={t('Reminder message')}>{(id) => <input id={id} className="input" value={text} maxLength={500} required onChange={(e) => setText(e.target.value)} />}</Field>
            : <Field label={t('What should the Bot do?')}>{(id) => <textarea id={id} className="textarea" rows={6} value={text} maxLength={20000} required onChange={(e) => setText(e.target.value)} />}</Field>}
          {isHook && (
            <Field label={t('Runs')}>{(id) => <Select id={id} label={t('Runs')} value={hookSched ? 'schedule' : 'webhook'} onChange={(v) => setHookSched(v === 'schedule')} options={[{ value: 'webhook', label: t('When its web link is called') }, { value: 'schedule', label: t('On a schedule instead') }]} />}</Field>
          )}
          {once !== null && <Field label={t('Date and time')}>{(id) => <input id={id} className="input" type="datetime-local" value={at} min={localInput(Date.now())} onChange={(e) => setAt(e.target.value)} />}</Field>}
          {pastTime && <p className="hint error-text" role="alert">{t('Pick a time in the future.')}</p>}
          {sched && (
            <div className="row gap wrap">
              <Field label={t('Repeat')}>{(id) => <Select id={id} label={t('Repeat')} value={freq} onChange={(v) => setFreq(v as Frequency)} options={FREQUENCIES} />}</Field>
              {freq === 'weekly' && <Field label={t('Day')}>{(id) => <Select id={id} label={t('Day')} value={dow} onChange={setDow} options={WEEKDAYS} />}</Field>}
              <Field label={freq === 'hourly' ? t('Minute past the hour') : t('Time')}>{(id) => <input id={id} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
            </div>
          )}
          {!r.reminder && <CodeTargetFields value={codeForm} onChange={setCodeForm} bot />}
          {codeWhy && <p className="hint error-text" role="alert">{codeWhy}</p>}
          <div className="row gap">
            <Button type="submit" disabled={!name.trim() || !text.trim() || pastTime || !!codeWhy} variant="primary" size="sm">{t('Save')}</Button>
            {(!name.trim() || !text.trim()) && <span className="hint">{!name.trim() ? t('Add a name to save.') : `Add ${r.reminder ? 'a message' : 'instructions'} to save.`}</span>}
            <Button type="button" onClick={onEditDone} size="sm">{t('Cancel')}</Button>
          </div>
        </form>
      ) : (
        body && (devMode || open) && <button type="button" className={`routine-prompt${open ? ' open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>{plainRoutineText(body)}</button>
      )}
      {children}
      <div className="routine-foot row">
        {body && !devMode && !editing && <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide prompt') : t('Show prompt')}</Button>}
        <span className="grow" />
        {r.state !== 'done' && !editing && !onMore && <Button aria-label={`Edit ${r.name}`} onClick={onEdit} variant="ghost" size="sm">{t('Edit')}</Button>}
        {onMore ? (
          <Tip label={t('More')}><Button aria-label={`More for ${r.name}`} aria-haspopup="menu" disabled={runningNow} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onMore({ x: b.left, y: b.bottom + 4 }) }} variant="ghost" className="icon routine-more"><Icon name="moreH" size={18} /></Button></Tip>
        ) : (
          <>
            <Button tip="Run now" aria-label={`Run ${r.name} now`} disabled={runningNow} onClick={onRun} variant="ghost" size="sm" className="icon"><Icon name="play" /></Button>
            <Button tip="Delete" aria-label={`Delete ${r.name}`} onClick={onDelete} variant="ghost" size="sm" className="icon"><Icon name="trash" /></Button>
          </>
        )}
      </div>
    </li>
  )
}
