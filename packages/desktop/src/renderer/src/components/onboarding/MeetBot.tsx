import type { Agent } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { emit } from '../../lib/bus'
import { Icon } from '../icons'
import { StarterShortcuts } from '../ShortcutList'
import { Crewmate } from '../crewmate'
import { botPatch, faceOf, faceOfAgent, FACES, nameAfterPick, nameOk, NAME_MAX } from './faces'
import { t } from '../../../../shared/i18n'

/**
 * Step 5: name and face for the first Bot, then its chat, where it greets the owner. Typing a first message is optional; nothing is sent until Send.
 * `done` saves nothing it did not change, finishes setup and lands in the chat; `text` (the sent message) is passed on.
 */
export function MeetBot({ bot, onDone }: { bot: Agent; onDone(text?: string): Promise<void> | void }) {
  const [face, setFace] = useState(() => faceOfAgent(bot).k)
  const [name, setName] = useState(bot.name)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const cur = faceOf(face)
  const shown = name.trim() || 'Bot'
  const go = async (text?: string) => {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const p = botPatch(bot, name, cur)
      if (Object.keys(p).length) await api.updateAgent(bot.id, p)
      await onDone(text)
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  const send = () => { const t = draft.trim(); if (t && nameOk(name)) void go(t) }
  return (
    <div className="setup-col setup-bot" style={{ width: 640 }}>
      <div className="setup-who">
        <Crewmate shape={cur.shape} color={cur.color} mood="idle" size={64} seed={cur.seed} label={`${shown}, your first Bot`} />
        <div className="setup-who-text">
          <div className="setup-name">
            <label htmlFor="setup-name">{t('Your first Bot')}</label>
            <input id="setup-name" type="text" aria-label={t('Bot name')} aria-invalid={!nameOk(name)} maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="setup-faces" role="group" aria-label={t('Pick a face')}>
            {FACES.map((f) => (
              <button key={f.k} type="button" aria-label={f.name} aria-pressed={f.k === face} onClick={() => { setName((n) => nameAfterPick(n, cur, f)); setFace(f.k) }}>
                <Crewmate shape={f.shape} color={f.color} mood="idle" size={28} seed={f.seed} still />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="setup-composer">
        <input type="text" aria-label={`Message ${shown}`} placeholder={`Message ${shown}`} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send() }} />
        <button type="button" className="setup-send" aria-label={t('Send')} disabled={!draft.trim() || !nameOk(name) || busy} onClick={send}><Icon name="send" size={14} /></button>
      </div>
      <section className="setup-keys" aria-label={t('Shortcuts')}>
        <div className="setup-keys-head"><h2>{t('Shortcuts')}</h2><button type="button" className="setup-quiet" onClick={() => emit('cheatsheet')}>{t('See all shortcuts')}</button></div>
        <StarterShortcuts />
      </section>
      {err && <p className="setup-bad" role="alert">{err}</p>}
      <div className="setup-nav">
        <span className={nameOk(name) ? 'setup-note' : 'setup-bad'} role="status">{nameOk(name) ? t('You can change the name and face any time.') : t('Give your Bot a name to continue.')}</span>
        <button type="button" className="setup-quiet" disabled={busy || !nameOk(name)} onClick={() => void go()}>{t('Skip, start with an empty chat')}</button>
      </div>
    </div>
  )
}
