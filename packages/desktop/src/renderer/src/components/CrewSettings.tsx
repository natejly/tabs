import { MAX_CREW_INSTRUCTIONS, CREW_COLORS, type CrewColor } from '@boathouse/protocol'
import { useState, type FormEvent } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { askConfirm, Avatar, Combobox, Field, Modal, Button } from '../ui'
import { BotFiles } from './BotFiles'
import { t } from '../../../shared/i18n'

export const COLOR_LABEL: Record<CrewColor, string> = { blue: 'Blue', green: 'Green', amber: 'Amber', red: 'Red', violet: 'Violet', gray: 'Gray' }

/** Crew settings: name, color, purpose (the shared instructions), shared files, members. */
export function CrewSettings({ id, onClose }: { id: string; onClose(): void }) {
  const { crews, setCrews, agents, refreshAgents, navigate, selectedId } = useApp()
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
  // Ungroup: the crew's files move to the main Bot; every member and its chat stays as it was.
  const remove = () => api.deleteCrew(id).then(() => { if (selectedId === id) navigate('chat'); return Promise.all([api.crews().then(setCrews), refreshAgents()]) }).then(onClose).catch((e2) => setErr(errText(e2)))
  const setMembers = (memberIds: string[]) => api.updateCrew(id, { memberIds })
    .then(() => Promise.all([api.crews().then(setCrews), refreshAgents()]))
    .catch((e2) => setErr(errText(e2)))
  return (
    <Modal title={t('Crew settings')} size="lg" onClose={onClose} footer={
      <>
        <Button type="button" onClick={() => void askConfirm({ title: `Delete ${crew.name}?`, confirmLabel: t('Delete crew'), body: `This removes the crew, its chat and its routines. Its shared files move to the main Bot. The Bots in it stay, with their own chats. It can't be undone.`, danger: true }).then((ok) => { if (ok) void remove() })} variant="danger">{t('Delete crew')}</Button>
        <span className="spacer" />
        <Button type="button" onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" form="crew-settings" disabled={busy || !name.trim()} loading={busy} variant="primary">{t('Save')}</Button>
      </>
    }>
      <form id="crew-settings" className="stack gap-4 crew-settings-form" onSubmit={save}>
        <div className="row gap-3">
          <div className="grow"><Field label={t('Name')}>{(fid) => <input id={fid} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field></div>
          <Field label={t('Color')}>{(fid) => (
            <select id={fid} value={color} onChange={(e) => setColor(e.target.value as CrewColor)}>
              {CREW_COLORS.map((c) => <option key={c} value={c}>{COLOR_LABEL[c]}</option>)}
            </select>
          )}</Field>
        </div>
        <fieldset>
          <legend>{t('Members')}</legend>
          {members.length === 0 ? <span className="hint">{t('No Bots in this crew yet. Add one below.')}</span> : (
            <ul className="list compact">
              {members.map((a) => (
                <li key={a.id} className="row gap">
                  <Avatar agent={a} size="sm" /><span className="truncate grow">{a.name}</span>
                  <Button type="button" aria-label={`Remove ${a.name} from ${crew.name}`} onClick={() => void setMembers(crew.memberIds.filter((m) => m !== a.id))} variant="ghost" size="sm">{t('Remove')}</Button>
                </li>
              ))}
            </ul>
          )}
          {others.length > 0 && (
            <Field label={t('Add Bot')}>{(fid) => (
              <Combobox id={fid} label={t('Add Bot')} value="" options={[...byLabel.keys()]}
                onChange={(l) => { const bid = byLabel.get(l); if (bid) void setMembers([...crew.memberIds, bid]) }} />
            )}</Field>
          )}
        </fieldset>
        <Field label={t('Purpose')}>{(fid) => (
          <>
            <textarea id={fid} rows={6} maxLength={MAX_CREW_INSTRUCTIONS} value={text} placeholder={t('A brief every Bot in this crew reads before it replies.')}
              onChange={(e) => setText(e.target.value)} />
            <span className="hint tnum crew-count" aria-live="polite">{text.length.toLocaleString()} / {MAX_CREW_INSTRUCTIONS.toLocaleString()}</span>
          </>
        )}</Field>
        <fieldset>
          <legend>{t('Files')}</legend>
          <BotFiles section={crew} onOpen={onClose} />
        </fieldset>
        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}
