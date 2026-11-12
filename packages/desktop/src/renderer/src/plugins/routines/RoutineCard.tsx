import type { Routine } from '@boathouse/protocol'
import { useState, type ReactNode } from 'react'
import { api } from '../../api'
import { lastText, nextText, routineSubtitle } from '../../lib/routines'
import { Switch, Tip } from '../../ui'
import { Icon } from '../../components/icons'

/** One routine as its own card: title + toggle, schedule, next/last, a 2-line prompt preview, a footer of actions. Shared by every routines list. */
export function RoutineCard({ routine: r, now, agentName, onOpen, onRun, onDelete, onToggle, onError, onContextMenu, onMore, children }: {
  routine: Routine
  now: number
  agentName?: string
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
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(r.name)
  const [text, setText] = useState(r.reminder ?? '')
  const body = r.reminder ?? r.prompt
  const next = r.state === 'active' && !r.needs && r.nextRunAt ? nextText(r, now) : r.state === 'active' ? 'On event' : nextText(r, now)
  const save = () => api.updateRoutine(r.id, { ...(name.trim() !== r.name ? { name: name.trim() } : {}), ...(text.trim() !== r.reminder ? { reminder: text.trim() } : {}) }).then(() => setEditing(false)).catch(onError)
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <li
      id={`routine-${r.id}`}
      className={`routine-item${r.state !== 'active' ? ' dim' : ''}${onOpen ? ' clickable' : ''}`}
      onContextMenu={onContextMenu}
      {...(onOpen ? { role: 'button', tabIndex: 0, onClick: onOpen, onKeyDown: (e: React.KeyboardEvent) => e.target === e.currentTarget && e.key === 'Enter' && onOpen() } : {})}
    >
      <div className="routine-top">
        <span className="routine-title item-title truncate" title={r.name}>{r.name}</span>
        {r.state !== 'done' && <span onClick={stop}><Switch checked={r.state === 'active'} label={`${r.state === 'active' ? 'Pause' : 'Resume'} ${r.name}`} onChange={onToggle} /></span>}
      </div>
      <div className="hint truncate">{routineSubtitle(r)}{agentName ? ` · ${agentName}` : ''}</div>
      <div className="hint truncate">{next} · {lastText(r, now)}</div>
      {editing ? (
        <form className="stack" onClick={stop} onSubmit={(e) => { e.preventDefault(); void save() }}>
          <input className="input" aria-label="Routine name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <input className="input" aria-label="Reminder message" value={text} maxLength={500} required onChange={(e) => setText(e.target.value)} />
          <div className="row gap">
            <button type="submit" className="btn sm primary" disabled={!name.trim() || !text.trim()}>Save</button>
            <button type="button" className="btn sm" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        body && <button type="button" className={`routine-prompt${open ? ' open' : ''}`} aria-expanded={open} onClick={(e) => { stop(e); setOpen(!open) }}>{body}</button>
      )}
      {children}
      <div className="routine-foot row" onClick={stop}>
        {r.reminder && !editing && <button className="btn sm ghost" onClick={() => { setName(r.name); setText(r.reminder ?? ''); setEditing(true) }}>Edit</button>}
        {onMore ? (
          <Tip label="More"><button className="btn icon sm ghost" aria-label={`More for ${r.name}`} aria-haspopup="menu" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onMore({ x: b.left, y: b.bottom + 4 }) }}><Icon name="moreH" size={14} /></button></Tip>
        ) : (
          <>
            <button className="btn icon sm ghost" title="Run now" aria-label={`Run ${r.name} now`} onClick={onRun}><Icon name="play" /></button>
            <button className="btn icon sm ghost" title="Delete" aria-label={`Delete ${r.name}`} onClick={onDelete}><Icon name="trash" /></button>
          </>
        )}
      </div>
    </li>
  )
}
