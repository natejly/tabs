import type { Agent } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../../api'
import { notifyError, useApp } from '../../../context'
import { emit } from '../../../lib/bus'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { Crewmate } from '../../crewmate'
import { botPatch, faceOf, faceOfAgent, FACES, nameAfterPick, nameOk, NAME_MAX } from '../faces'
import type { SetupSection } from './types'
import './sections.css'

/** The first message, held until the owner leaves through Start: sent if an agent can answer, else put in the chat box. */
let queued: { botId: string; text: string } | undefined
let saved = false

const mainBot = (agents: Agent[]): Agent | undefined => agents.find((a) => a.isMain) ?? agents[0]

function Form({ bot, onDone }: { bot: Agent; onDone(): void }) {
  const { refreshAgents } = useApp()
  const [face, setFace] = useState(() => faceOfAgent(bot).k)
  const [name, setName] = useState(bot.name)
  const [draft, setDraft] = useState(queued?.text ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const cur = faceOf(face)
  const shown = name.trim() || 'Bot'
  const save = async () => {
    if (busy || !nameOk(name)) return
    setBusy(true); setErr('')
    try {
      const patch = botPatch(bot, name, cur)
      if (Object.keys(patch).length) { await api.updateAgent(bot.id, patch); await refreshAgents().catch(() => {}) }
      queued = draft.trim() ? { botId: bot.id, text: draft.trim() } : undefined
      saved = true
      onDone()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <form className="sec-body" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div className="sec-who">
        <Crewmate shape={cur.shape} color={cur.color} mood="idle" size={48} seed={cur.seed} label={`${shown}, your first Bot`} />
        <div className="sec-who-text">
          <label className="sec-field"><span>{t('Name')}</span><input type="text" aria-label={t('Bot name')} aria-invalid={!nameOk(name)} maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="sec-faces" role="group" aria-label={t('Pick a face')}>
            {FACES.map((f) => (
              <Button key={f.k} variant="ghost" className="sec-face" aria-label={f.name} aria-pressed={f.k === face} onClick={() => { setName((n) => nameAfterPick(n, cur, f)); setFace(f.k) }}>
                <Crewmate shape={f.shape} color={f.color} mood="idle" size={28} seed={f.seed} still />
              </Button>
            ))}
          </div>
        </div>
      </div>
      <label className="sec-field"><span>{t('First message (optional). It is sent when you press Start with an agent ready.')}</span><input type="text" placeholder={`Message ${shown}`} value={draft} onChange={(e) => setDraft(e.target.value)} /></label>
      {!nameOk(name) && <p className="sec-bad" role="status">{t('Give your Bot a name to continue.')}</p>}
      {err && <p className="sec-bad" role="alert">{err}</p>}
      <div className="sec-actions"><Button type="submit" size="sm" variant="primary" loading={busy} disabled={!nameOk(name)}>{t('Save')}</Button></div>
    </form>
  )
}

function Body({ onDone }: { onDone(): void }) {
  const bot = mainBot(useApp().agents)
  return bot ? <Form key={bot.id} bot={bot} onDone={onDone} /> : <p className="sec-note" role="status">{t('Loading…')}</p>
}

export const bot: SetupSection = {
  id: 'bot',
  order: 60,
  title: () => t('Your Bot'),
  desc: () => t('Give your first Bot a name and a face.'),
  action: () => t('Edit'),
  useStatus: () => {
    const main = mainBot(useApp().agents)
    return main && (saved || main.avatarBy === 'owner') ? { done: true, text: main.name } : { done: false }
  },
  Body,
  onStart: async () => {
    const q = queued
    queued = undefined
    if (q) await api.sendPrompt(q.botId, q.text).catch(notifyError)
  },
  onStartUnready: () => {
    const q = queued
    queued = undefined
    if (q) setTimeout(() => emit('composer-append', { agentId: q.botId, text: q.text }), 150) // the chat's composer must be mounted
  },
}
