import { MAX_CREW_INSTRUCTIONS, CREW_COLORS, CREW_STYLES, MAX_DISCUSS_ROUNDS, type CrewColor, type Crew } from '@boathouse/protocol'
import { useState, type FormEvent } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { Avatar, Combobox, Field, Modal } from '../ui'
import { clampRounds, STYLE_LABEL, styleNote } from '../lib/floor'
import { BotFiles } from './BotFiles'
import { CrewTestFloor } from './CrewTestFloor'

export const COLOR_LABEL: Record<CrewColor, string> = { blue: 'Blue', green: 'Green', amber: 'Amber', red: 'Red', violet: 'Violet', gray: 'Gray' }

/** Crew settings: name, color, shared instructions, shared files, members. */
export function CrewSettings({ id, onClose }: { id: string; onClose(): void }) {
  const { crews, setCrews, agents, refreshAgents } = useApp()
  const crew = crews.crews.find((s) => s.id === id)
  const [name, setName] = useState(crew?.name ?? '')
  const [color, setColor] = useState<CrewColor>(crew?.color ?? 'blue')
  const [text, setText] = useState(crew?.instructions ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!crew) return null
  const members = crew.memberIds.map((m) => agents.find((a) => a.id === m)).filter((a) => !!a)
  const others = agents.filter((a) => !crew.memberIds.includes(a.id))
  // Combobox picks strings: label each Bot by name, adding a short id when two share a name.
  const label = (a: { id: string; name: string }) => (agents.filter((x) => x.name === a.name).length > 1 ? `${a.name} · ${a.id.slice(0, 4)}` : a.name)
  const byLabel = new Map(others.map((a) => [label(a), a.id]))

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try { await api.updateCrew(id, { name: name.trim(), color, instructions: text }); onClose() } catch (e2) { setErr(errText(e2)); setBusy(false) }
  }
  const setMembers = (memberIds: string[]) => api.updateCrew(id, { memberIds })
    .then(() => Promise.all([api.crews().then(setCrews), refreshAgents()]))
    .catch((e2) => setErr(errText(e2)))
  // Floor settings save on change, like Members.
  const setFloor = (patch: Partial<Pick<Crew, 'leadId' | 'style' | 'discussRounds' | 'participation'>>) => api.updateCrew(id, patch)
    .then(() => api.crews().then(setCrews))
    .catch((e2) => setErr(errText(e2)))

  return (
    <Modal title="Crew settings" size="lg" onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" form="crew-settings" className="btn primary" disabled={busy || !name.trim()} aria-busy={busy}>Save</button>
      </>
    }>
      <form id="crew-settings" className="stack gap-4" onSubmit={save}>
        <div className="row gap-3">
          <div className="grow"><Field label="Name">{(fid) => <input id={fid} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field></div>
          <Field label="Color">{(fid) => (
            <select id={fid} value={color} onChange={(e) => setColor(e.target.value as CrewColor)}>
              {CREW_COLORS.map((c) => <option key={c} value={c}>{COLOR_LABEL[c]}</option>)}
            </select>
          )}</Field>
        </div>
        <Field label="Instructions">{(fid) => (
          <>
            <textarea id={fid} rows={6} maxLength={MAX_CREW_INSTRUCTIONS} value={text} placeholder="A brief every Bot in this crew reads before it replies."
              onChange={(e) => setText(e.target.value)} />
            <span className="hint tnum crew-count" aria-live="polite">{text.length.toLocaleString()} / {MAX_CREW_INSTRUCTIONS.toLocaleString()}</span>
          </>
        )}</Field>
        <fieldset>
          <legend>Files</legend>
          <BotFiles section={crew} onOpen={onClose} />
        </fieldset>
        <fieldset>
          <legend>Members</legend>
          {members.length === 0 ? <span className="hint">No Bots in this crew yet. Add one below.</span> : (
            <ul className="list compact">
              {members.map((a) => (
                <li key={a.id} className="row gap">
                  <Avatar agent={a} size="sm" /><span className="truncate grow">{a.name}</span>
                  <button type="button" className="btn sm ghost" aria-label={`Remove ${a.name} from ${crew.name}`} onClick={() => void setMembers(crew.memberIds.filter((m) => m !== a.id))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          {others.length > 0 && (
            <Field label="Add Bot">{(fid) => (
              <Combobox id={fid} label="Add Bot" value="" options={[...byLabel.keys()]}
                onChange={(l) => { const bid = byLabel.get(l); if (bid) void setMembers([...crew.memberIds, bid]) }} />
            )}</Field>
          )}
        </fieldset>
        {members.length > 0 && (
          <fieldset className="stack gap-3">
            <legend>Speaking</legend>
            <Field label="Lead Bot">{(fid) => (
              <>
                <select id={fid} value={crew.leadId} onChange={(e) => void setFloor({ leadId: e.target.value })}>
                  {members.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <span className="hint">Answers when nobody is sure, and sums up discussions.</span>
              </>
            )}</Field>
            <div className="stack gap-1">
              <span className="field-label" id="crew-style-l">Speaking style</span>
              <div className="seg" role="radiogroup" aria-labelledby="crew-style-l">
                {CREW_STYLES.map((st) => <button key={st} type="button" role="radio" aria-checked={crew.style === st} onClick={() => void setFloor({ style: st })}>{STYLE_LABEL[st]}</button>)}
              </div>
              <span className="hint">{styleNote(crew.style, crew.discussRounds)}</span>
            </div>
            {crew.style === 'discuss' && (
              <Field label="Discussion rounds">{(fid) => (
                <select id={fid} value={clampRounds(crew.discussRounds)} onChange={(e) => void setFloor({ discussRounds: Number(e.target.value) })}>
                  {Array.from({ length: MAX_DISCUSS_ROUNDS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} {n === 1 ? 'round' : 'rounds'}</option>)}
                </select>
              )}</Field>
            )}
            <div className="stack gap-1">
              <span className="field-label">Takes part in this crew</span>
              <ul className="list compact">
                {members.map((a) => {
                  const on = crew.participation?.[a.id] !== 'muted'
                  return (
                    <li key={a.id} className="row gap">
                      <Avatar agent={a} size="sm" /><span className="truncate grow">{a.name}</span>
                      <button type="button" role="switch" className="switch" aria-checked={on} aria-label={`${a.name} takes part`}
                        onClick={() => void setFloor({ participation: { ...crew.participation, [a.id]: on ? 'muted' : 'on' } })} />
                    </li>
                  )
                })}
              </ul>
            </div>
          </fieldset>
        )}
        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
      {members.length > 0 && <CrewTestFloor crew={crew} />}
    </Modal>
  )
}
