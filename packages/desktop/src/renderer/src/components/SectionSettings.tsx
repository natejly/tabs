import { MAX_SECTION_INSTRUCTIONS, SECTION_COLORS, type SectionColor } from '@grokbot/protocol'
import { useState, type FormEvent } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { Avatar, Field, Modal } from '../ui'
import { BotFiles } from './BotFiles'

export const COLOR_LABEL: Record<SectionColor, string> = { blue: 'Blue', green: 'Green', amber: 'Amber', red: 'Red', violet: 'Violet', gray: 'Gray' }

/** Section settings: name, color, shared instructions, shared files, members. */
export function SectionSettings({ id, onClose }: { id: string; onClose(): void }) {
  const { sections, agents, refreshAgents } = useApp()
  const section = sections.sections.find((s) => s.id === id)
  const [name, setName] = useState(section?.name ?? '')
  const [color, setColor] = useState<SectionColor>(section?.color ?? 'blue')
  const [text, setText] = useState(section?.instructions ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!section) return null
  const members = agents.filter((a) => a.sectionId === id)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try { await api.updateSection(id, { name: name.trim(), color, instructions: text }); onClose() } catch (e2) { setErr(errText(e2)); setBusy(false) }
  }
  const remove = (agentId: string) => api.updateAgent(agentId, { sectionId: null }).then(refreshAgents).catch((e2) => setErr(errText(e2)))

  return (
    <Modal title="Section settings" size="lg" onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" form="section-settings" className="btn primary" disabled={busy || !name.trim()} aria-busy={busy}>Save</button>
      </>
    }>
      <form id="section-settings" className="stack gap-4" onSubmit={save}>
        <div className="row gap-3">
          <div className="grow"><Field label="Name">{(fid) => <input id={fid} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field></div>
          <Field label="Color">{(fid) => (
            <select id={fid} value={color} onChange={(e) => setColor(e.target.value as SectionColor)}>
              {SECTION_COLORS.map((c) => <option key={c} value={c}>{COLOR_LABEL[c]}</option>)}
            </select>
          )}</Field>
        </div>
        <Field label="Instructions">{(fid) => (
          <>
            <textarea id={fid} rows={6} maxLength={MAX_SECTION_INSTRUCTIONS} value={text} placeholder="A brief every Bot and group chat in this section reads before it replies."
              onChange={(e) => setText(e.target.value)} />
            <span className="hint tnum section-count" aria-live="polite">{text.length.toLocaleString()} / {MAX_SECTION_INSTRUCTIONS.toLocaleString()}</span>
          </>
        )}</Field>
        <fieldset>
          <legend>Files</legend>
          <BotFiles section={section} onOpen={onClose} />
        </fieldset>
        <fieldset>
          <legend>Members</legend>
          {members.length === 0 ? <span className="hint">Nothing in this section yet. Drag a Bot onto it or use Move to.</span> : (
            <ul className="list compact">
              {members.map((a) => (
                <li key={a.id} className="row gap">
                  <Avatar agent={a} size="sm" /><span className="truncate grow">{a.name}</span>
                  {a.kind === 'room' && <span className="badge">Group</span>}
                  <button type="button" className="btn sm ghost" aria-label={`Remove ${a.name} from ${section.name}`} onClick={() => void remove(a.id)}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}
