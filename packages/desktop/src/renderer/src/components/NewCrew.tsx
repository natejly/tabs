import { MAX_CREW_INSTRUCTIONS } from '@boathouse/protocol'
import { useState, type FormEvent } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { roleLine } from '../lib/crew'
import { Avatar, Field, Modal, Button } from '../ui'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'

/** New crew: name, starting Bots, optional purpose. `preselect` seeds the Bots (the "New crew…" menu on a Bot). */
export function NewCrew({ preselect, onClose }: { preselect: string[]; onClose(): void }) {
  const { agents, setCrews, refreshAgents, select } = useApp()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>(preselect)
  const [purpose, setPurpose] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const bots = agents.filter((a) => !a.isMain && !a.archived && !a.hidden)
  const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  const create = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      const c = await api.createCrew({ name: name.trim(), memberIds: picked, instructions: purpose })
      void refreshAgents()
      setCrews(await api.crews())
      select(c.id)
      onClose()
    } catch (e2) { setErr(errText(e2)); setBusy(false) }
  }

  return (
    <Modal title={t('New crew')} onClose={onClose} footer={
      <>
        <span className="spacer" />
        <Button type="button" onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" form="new-crew" disabled={busy || !name.trim()} loading={busy} variant="primary">{t('Create')}</Button>
      </>
    }>
      <form id="new-crew" className="stack gap-4" onSubmit={create}>
        <Field label={t('Name')}>{(fid) => <input id={fid} autoFocus required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        {bots.length > 0 && (
          <div className="stack gap-2">
            <span className="label" id="new-crew-bots">{t('Bots')}</span>
            <ul className="list compact new-crew-bots" aria-labelledby="new-crew-bots">
              {bots.map((a) => (
                <li key={a.id}>
                  <button type="button" role="checkbox" aria-checked={picked.includes(a.id)} className="new-crew-row" onClick={() => flip(a.id)}>
                    <Avatar agent={a} size="sm" />
                    <span className="grow truncate">{a.name}</span>
                    <span className="hint truncate">{roleLine(a.instructions)}</span>
                    <span className="new-crew-check" aria-hidden="true">{picked.includes(a.id) && <Icon name="check" size={14} />}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Field label={t('Purpose')}>{(fid) => <textarea id={fid} rows={3} maxLength={MAX_CREW_INSTRUCTIONS} placeholder={t('Optional')} value={purpose} onChange={(e) => setPurpose(e.target.value)} />}</Field>
        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}
