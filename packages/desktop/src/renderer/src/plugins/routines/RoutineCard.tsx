import { plainRoutineText } from '../../lib/routineText'
import type { Routine } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../../api'
import { buildCron, FREQUENCIES, lastText, nextText, parseCron, routineSubtitle, WEEKDAYS, type Frequency } from '../../lib/routines'
import { Field, Switch, Tip, Button, Select, Spinner } from '../../ui'
import { useRunningRoutines } from './runNow'
import { Icon } from '../../components/icons'
import { useApp } from '../../context'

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
  const sched = r.trigger.kind === 'cron' ? parseCron(r.trigger.cron) : null // null: not a shape the picker makes, so the schedule is left alone
  const [freq, setFreq] = useState<Frequency>(sched?.freq ?? 'daily')
  const [time, setTime] = useState(sched?.time ?? '09:00')
  const [dow, setDow] = useState(sched?.dow ?? '1')
  useEffect(() => { if (editing) { setName(r.name); setText(r.reminder ?? r.prompt); setFreq(sched?.freq ?? 'daily'); setTime(sched?.time ?? '09:00'); setDow(sched?.dow ?? '1') } }, [editing]) // eslint-disable-line react-hooks/exhaustive-deps
  const body = r.reminder ?? r.prompt
  const next = r.state === 'active' && !r.needs && r.nextRunAt ? nextText(r, now) : r.state === 'active' ? 'On event' : nextText(r, now)
  const save = () => {
    const base = r.reminder ?? r.prompt
    const cron = sched ? buildCron(freq, time, dow) : undefined
    const cronChanged = cron !== undefined && r.trigger.kind === 'cron' && cron !== r.trigger.cron
    return api.updateRoutine(r.id, {
      ...(name.trim() !== r.name ? { name: name.trim() } : {}),
      ...(text.trim() !== base ? (r.reminder ? { reminder: text.trim() } : { prompt: text.trim() }) : {}),
      ...(cronChanged ? { cron } : {}),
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
      {devMode ? (
        <>
          <div className="hint truncate">{routineSubtitle(r)}{agentName ? ` · ${agentName}` : ''}</div>
          <div className="hint truncate">{next} · {lastText(r, now)}</div>
        </>
      ) : (
        <>
          {r.reminder && <div className="hint truncate">Reminder: {r.reminder}</div>}
          <div className="hint truncate">{routineSubtitle(r)}{agentName ? ` · ${agentName}` : ''}{r.state === 'active' && r.nextRunAt ? ` · next ${next}` : ''}</div>
        </>
      )}
      {editing ? (
        <form className="stack" onClick={stop} onSubmit={(e) => { e.preventDefault(); void save() }}>
          <input className="input" aria-label="Routine name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          {r.reminder
            ? <input className="input" aria-label="Reminder message" value={text} maxLength={500} required onChange={(e) => setText(e.target.value)} />
            : <textarea className="textarea" aria-label="Instructions" rows={6} value={text} maxLength={20000} required onChange={(e) => setText(e.target.value)} />}
          {sched && (
            <div className="row gap wrap">
              <Field label="Repeat">{(id) => <Select id={id} label="Repeat" value={freq} onChange={(v) => setFreq(v as Frequency)} options={FREQUENCIES} />}</Field>
              {freq === 'weekly' && <Field label="Day">{(id) => <Select id={id} label="Day" value={dow} onChange={setDow} options={WEEKDAYS} />}</Field>}
              <Field label={freq === 'hourly' ? 'Minute past the hour' : 'Time'}>{(id) => <input id={id} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
            </div>
          )}
          <div className="row gap">
            <Button type="submit" disabled={!name.trim() || !text.trim()} variant="primary" size="sm">Save</Button>
            <Button type="button" onClick={onEditDone} size="sm">Cancel</Button>
          </div>
        </form>
      ) : (
        body && (devMode || open) && <button type="button" className={`routine-prompt${open ? ' open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>{plainRoutineText(body)}</button>
      )}
      {children}
      <div className="routine-foot row">
        {body && !devMode && !editing && <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide prompt' : 'Show prompt'}</Button>}
        <span className="grow" />
        {runningNow && <span className="routine-running hint row gap" role="status"><Spinner label="Running" /> Running</span>}
        {r.state !== 'done' && !editing && !onMore && <Button aria-label={`Edit ${r.name}`} onClick={onEdit} variant="ghost" size="sm">Edit</Button>}
        {onMore ? (
          <Tip label="More"><Button aria-label={`More for ${r.name}`} aria-haspopup="menu" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onMore({ x: b.left, y: b.bottom + 4 }) }} variant="ghost" className="icon routine-more"><Icon name="moreH" size={18} /></Button></Tip>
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
