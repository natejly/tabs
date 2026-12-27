import type { MeetingSetup } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { isMock } from '../../lib/mock'
import { audioInputs, autoProvider, clientPlatform, providerRows, type Pick } from './lib/captureSlot'
import { MOCK_DEVICES } from './lib/mock'
import { prefs } from './lib/prefs'
import { recorder, type DialogInit } from './lib/recorder'
import { CONSENT_LINE, CONSENT_TEXT, NO_KEY_HINT } from './lib/text'
import { pickUpcoming } from './lib/upcoming'
import { Field, Modal, Button } from '../../ui'
import { useRecorder } from './hooks'
import { t } from '../../../../shared/i18n'

export function StartMeetingDialog({ init }: { init: DialogInit }) {
  const { agents } = useApp()
  const r = useRecorder()
  const bots = agents.filter((a) => a.kind === 'bot')
  const saved = prefs.get('meetings.defaultAgent')
  const [agentId, setAgentId] = useState(() => init.agentId ?? (bots.find((a) => a.id === saved) ?? bots.find((a) => a.isMain) ?? bots[0])?.id ?? '')
  const [title, setTitle] = useState(init.title)
  const [event, setEvent] = useState<{ id?: string; attendees?: string[] }>({ id: init.calendarEventId, attendees: init.attendees })
  const [pick, setPick] = useState<Pick>('auto')
  const [mic, setMic] = useState(prefs.get('meetings.micDevice') ?? '')
  const [sys, setSys] = useState(prefs.get('meetings.systemDevice') ?? '')
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([])
  const [setup, setSetup] = useState<MeetingSetup | null>(null)
  const [sck, setSck] = useState(false)
  const [consent, setConsent] = useState(() => prefs.consentSeen())
  const [copied, setCopied] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const client = clientPlatform()

  useEffect(() => {
    api.meetingsSetup(client).then(setSetup).catch((e) => setErr(errText(e)))
    if (isMock()) setDevices(MOCK_DEVICES); else void audioInputs().then(setDevices)
    void (window.desktop.meetings?.sck.available().then(setSck).catch(() => {}))
    if (!init.title) api.meetingsUpcoming().then((l) => {
      const m = pickUpcoming(l, Date.now())
      if (m) { setTitle((t) => t || m.title); setEvent({ id: m.id, attendees: m.attendees }) }
    }).catch(() => {})
  }, [client, init.title])

  const local = { sck, deviceChosen: !!sys }
  const rows = useMemo(() => providerRows(setup, local, client), [setup, sck, sys, client]) // eslint-disable-line react-hooks/exhaustive-deps
  const auto = rows.find((x) => x.id === autoProvider(rows, client))
  const blocked = setup ? !setup.transcriber.ready : false
  const starting = r.phase === 'starting'
  const unread = !consent && !blocked // the recording note above is all that keeps Start off

  const start = () => {
    setErr(null)
    prefs.set('meetings.defaultAgent', agentId); prefs.set('meetings.micDevice', mic); prefs.set('meetings.systemDevice', sys)
    recorder.start({ consented: consent, agentId, title, calendarEventId: event.id, attendees: event.attendees, providerPick: pick, micDeviceId: mic || undefined, systemDeviceId: sys || undefined }).catch((e) => setErr(errText(e)))
  }
  const gotIt = () => { prefs.set('meetings.consentSeen', '1'); setConsent(true) }
  const copy = () => { void navigator.clipboard.writeText(CONSENT_LINE).then(() => setCopied(true)).catch(() => {}) }

  return (
    <Modal title={t('Start a meeting')} onClose={() => recorder.closeDialog()} footer={
      <>
        {unread && <span className="hint grow" id="mt-why" role="status">{t('Press Got it to start.')}</span>}
        <Button onClick={() => recorder.closeDialog()} variant="ghost">{t('Cancel')}</Button>
        <Button disabled={blocked || !setup || !consent || starting} aria-describedby={unread ? 'mt-why' : undefined} loading={starting} onClick={start} variant="primary">{t('Start')}</Button>
      </>
    }>
      <div className="mt-dialog">
        {blocked && <div className="banner warn" role="status"><div className="banner-text">{setup?.transcriber.hint || NO_KEY_HINT}</div></div>}
        {!consent && (
          <div className="mt-consent" role="note">
            <p>{CONSENT_TEXT}</p>
            <div className="mt-actions">
              <Button onClick={copy} size="sm">{copied ? t('Copied') : t('Copy a line to say')}</Button>
              <Button onClick={gotIt} variant="primary" size="sm">{t('Got it')}</Button>
            </div>
          </div>
        )}
        <Field label={t('Bot')}>
          {(id) => <select id={id} value={agentId} onChange={(e) => setAgentId(e.target.value)}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        </Field>
        <Field label={t('Title')}>{(id) => <input id={id} value={title} placeholder={t('Untitled meeting')} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label={t('System audio (what others say)')}>
          {(id) => (
            <select id={id} value={pick} onChange={(e) => setPick(e.target.value as Pick)}>
              <option value="auto">{t('Auto ({v0})', { v0: auto?.label ?? 'Microphone only' })}</option>
              {rows.map((x) => <option key={x.id} value={x.id} disabled={!x.available}>{x.label}{x.available ? '' : ` (${x.reason})`}</option>)}
            </select>
          )}
        </Field>
        <Field label={t('Microphone')}>
          {(id) => <select id={id} value={mic} onChange={(e) => setMic(e.target.value)}><option value="">{t('Default microphone')}</option>{devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select>}
        </Field>
        <Field label={t('System audio device (BlackHole, Loopback)')}>
          {(id) => <select id={id} value={sys} onChange={(e) => setSys(e.target.value)}><option value="">{t('None')}</option>{devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select>}
        </Field>
        {(err || r.error) && <div className="error-text" role="alert">{err ?? errText(r.error)}</div>}
      </div>
    </Modal>
  )
}
