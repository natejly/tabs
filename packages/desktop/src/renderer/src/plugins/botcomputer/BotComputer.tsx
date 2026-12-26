import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { askConfirm, Banner, Button, Field, SegmentedControl, Select, type SelectOption } from '../../ui'
import { decide, loadComputer, postDigestNow, saveComputer, setAlwaysOn, stopAllProcs, wipeComputer, type Autonomy, type ComputerInfo } from './lib'
import { t } from '../../../../shared/i18n'
import './botcomputer.css'

const LEVELS: { value: Autonomy; label: string }[] = [{ value: 'report', get label() { return t('Report only') } }, { value: 'workspace', get label() { return t('Act in its computer') } }, { value: 'full', get label() { return t('Full (gated)') } }]
const PAUSE: Record<string, string> = { usd: 'its daily dollar limit', minutes: 'its daily computer time', disk: 'its disk limit' }

/** The Bot's computer, re-read every 5 s, and one busy action at a time. */
function useBotComputer(agentId: string | undefined, toast: (m: string) => void) {
  const [d, setD] = useState<ComputerInfo | null>(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(() => { if (agentId) loadComputer(agentId).then(setD).catch(() => setD(null)) }, [agentId])
  useEffect(() => { setD(null); load(); const t = setInterval(load, 5000); return () => clearInterval(t) }, [load])
  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try { await fn(); if (done) toast(done) } catch (e) { toast(errText(e)) }
    setBusy(''); load()
  }
  return { d, busy, act }
}

/** Computer and logins, in the Bot's Details tab: its own computer (where, how full, what runs), how much it may do alone, and what it did. */
export function BotComputer({ agentId }: { agentId?: string }) {
  const { toast } = useApp()
  const { d, busy, act } = useBotComputer(agentId, toast)
  if (!agentId || !d) return null
  const s = d.settings, st = d.status
  const hostOptions: SelectOption[] = d.hosts.map((h) => ({ value: h.id, label: `${h.label}${h.alwaysOn ? ' (always on)' : ''}${h.canHost ? '' : ' (not available yet)'}`, disabled: !h.canHost }))
  const host = d.hosts.find((h) => h.id === d.hostId)
  const pct = Math.min(100, Math.round((st.diskMb / Math.max(1, st.quotaMb)) * 100))
  const num = (label: string, value: number, key: string, unit: string) => (
    <Field label={label}>{(id) => (<>
      <input id={id} className="input bc-num" type="number" min={0} step={key === 'dailyUsd' ? 0.5 : 10} defaultValue={value} key={`${key}-${value}`} aria-label={label}
        onBlur={(e) => { const n = Number(e.currentTarget.value); if (Number.isFinite(n) && n !== value) void act(key, () => saveComputer(agentId, { [key]: n }), 'Saved') }} />
      <span className="hint">{unit}</span></>
    )}</Field>
  )
  return (
    <section className="pane-section bc" aria-label={t('Computer')} data-testid="bot-computer">
      <div className="bset-block">
        <h3 className="pane-title">{t('Computer')}</h3>
        <Field label={t('Runs on')}>{(id) => (
          <Select id={id} label={t('Runs on')} value={d.hostId} options={hostOptions} onChange={(v) => void act('host', () => saveComputer(agentId, { hostId: v }), 'Saved')} />
        )}</Field>
        {host && !host.server && <p className="hint">{host.reason}</p>}
        {host && host.canHost && <div className="row gap"><span className="hint">{host.alwaysOn ? `${host.label} is marked always on.` : `${host.label} is not marked always on.`}</span>
          <Button size="sm" variant="ghost" onClick={() => void act('on', () => setAlwaysOn(host.id, !host.alwaysOn))}>{host.alwaysOn ? t('Unmark') : t('Mark always on')}</Button></div>}
        <div className="bset-row"><div><strong>{t('Folder')}</strong><span className="hint mono bc-path" data-testid="bc-path">{st.home}</span></div></div>
        <div className="bset-row"><div><strong>{t('Isolation')}</strong><span className="hint">{st.isolation === 'sandbox' ? t('Your files and Tabs data are hidden from its commands') : t('Command rules only: its commands can see this computer')}</span></div></div>
        <div className="bset-row bc-disk"><div><strong>{t('Disk')}</strong><span className="hint">{t('{diskMb} MB of {quotaMb} MB', { diskMb: st.diskMb, quotaMb: st.quotaMb })}</span></div>
          <div className="bc-bar" role="progressbar" aria-label={t('Disk used')} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className={pct > 85 ? 'bc-bar-fill warn' : 'bc-bar-fill'} style={{ width: `${pct}%` }} /></div></div>
        <div className="bset-row"><div><strong>{t('Running now')}</strong>
          {st.processes.length === 0 ? <span className="hint">{t('Nothing')}</span> : st.processes.map((p) => <span key={p.id} className="hint mono truncate" title={p.command}>{p.command} · {formatRelative(p.startedAt, Date.now())}</span>)}</div>
          <div className="row gap bc-btns">
            <Button size="sm" variant="secondary" loading={busy === 'stop'} disabled={st.processes.length === 0} onClick={() => void act('stop', () => stopAllProcs(agentId), 'Stopped')}>{t('Stop all')}</Button>
            <Button size="sm" variant="danger" loading={busy === 'wipe'} onClick={async () => {
              if (await askConfirm({ title: t('Wipe this Bot\'s computer?'), body: 'This deletes everything in its home folder: clones, branches that were not pushed, files and logs. Running processes stop. Its settings and watches stay.', confirmLabel: t('Wipe'), danger: true })) void act('wipe', () => wipeComputer(agentId), 'Wiped')
            }}>{t('Wipe')}</Button></div></div>
      </div>

      <div className="bset-block" data-testid="bot-autonomy">
        <h3 className="pane-title">{t('Autonomy')}</h3>
        <SegmentedControl label={t('Autonomy')} value={s.autonomy} options={LEVELS} onChange={(v) => void act('autonomy', () => saveComputer(agentId, { autonomy: v }), 'Saved')} />
        <p className="hint">{d.levels[s.autonomy].says}</p>
        <p className="hint">{t('Risky actions always wait for you, however long it takes: pushing to main, sending a message, deleting outside its computer, spending money and using your accounts.')}</p>
        {num('Daily dollar limit', s.dailyUsd, 'dailyUsd', s.dailyUsd === 0 ? `Off. ${st.spentUsd ? `$${st.spentUsd.toFixed(2)} so far today.` : 'The Settings limit still applies.'}` : `$${st.spentUsd.toFixed(2)} so far today`)}
        {num('Daily computer time (minutes)', s.dailyMinutes, 'dailyMinutes', `${st.minutesToday} used today`)}
      </div>

      <div className="bset-block" data-testid="bot-activity">
        <div className="row gap"><h3 className="pane-title grow">{t('Activity')}</h3><Button size="sm" variant="secondary" loading={busy === 'digest'} onClick={() => void act('digest', async () => { const r = await postDigestNow(agentId); toast(r.posted ? 'Posted to its chat' : 'Nothing to report yet') })}>{t('Post digest now')}</Button></div>
        {d.log.length === 0 && <p className="hint">{t('Nothing yet.')}</p>}
        {d.log.slice(0, 12).map((r) => <div className="bc-log" key={r.id}><span className="hint bc-when">{formatRelative(r.at, Date.now())}</span><span className={r.notable ? '' : 'hint'}>{r.text}</span></div>)}
      </div>
    </section>
  )
}

/** What the Bot cannot go on without: a daily limit it hit, and the actions waiting for a yes. Nothing at all otherwise. */
export function BotWaiting({ agentId }: { agentId?: string }) {
  const { toast } = useApp()
  const { d, busy, act } = useBotComputer(agentId, toast)
  const pending = d?.actions.filter((a) => a.status === 'pending') ?? [], s = d?.settings
  if (!agentId || !s || (!pending.length && !s.paused)) return null
  return (
    <section className="pane-section bc" aria-label={t('Waiting on you')} data-testid="bot-waiting">
      <h3 className="pane-title">{t('Waiting on you')}</h3>
      {s.paused && (
        <Banner kind="warn">{t('Paused: this Bot reached {what}.', { what: PAUSE[s.paused.reason] })} {s.paused.reason === 'disk' ? t('Free some space or wipe its computer.') : t('It resumes tomorrow.')}{' '}
          <Button size="sm" variant="secondary" loading={busy === 'resume'} onClick={() => void act('resume', () => saveComputer(agentId, { resume: true }), 'Resumed')}>{t('Resume now')}</Button></Banner>
      )}
      {pending.map((a) => (
        <div className="bset-row" key={a.id} data-testid={`bc-action-${a.id}`}>
          <div><strong>{a.title}</strong><span className="hint">{a.why}</span><span className="hint mono truncate">{a.command}</span>{a.tainted && <span className="hint">{t('It had read outside content (a watch event) before it asked.')}</span>}</div>
          <div className="row gap bc-btns"><Button size="sm" variant="primary" loading={busy === a.id} onClick={() => void act(a.id, () => decide(a.id, 'approve'), 'Approved')}>{t('Approve')}</Button>
            <Button size="sm" variant="secondary" onClick={() => void act(a.id, () => decide(a.id, 'deny'), 'Denied')}>{t('Deny')}</Button></div>
        </div>))}
    </section>
  )
}
