import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { askConfirm, Banner, Button, Field, SegmentedControl, Select, type SelectOption } from '../../ui'
import { decide, loadComputer, postDigestNow, saveComputer, setAlwaysOn, stopAllProcs, wipeComputer, type Autonomy, type ComputerInfo } from './lib'
import './botcomputer.css'

const LEVELS: { value: Autonomy; label: string }[] = [{ value: 'report', label: 'Report only' }, { value: 'workspace', label: 'Act in its computer' }, { value: 'full', label: 'Full (gated)' }]
const PAUSE: Record<string, string> = { usd: 'its daily dollar limit', minutes: 'its daily computer time', disk: 'its disk limit' }

/** The Bot's Details tab: its own computer (where, how full, what runs), how much it may do alone, what waits on you, and what it did. */
export function BotComputer({ agentId }: { agentId?: string }) {
  const { toast } = useApp()
  const [d, setD] = useState<ComputerInfo | null>(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(() => { if (agentId) loadComputer(agentId).then(setD).catch(() => setD(null)) }, [agentId])
  useEffect(() => { setD(null); load(); const t = setInterval(load, 5000); return () => clearInterval(t) }, [load])
  if (!agentId || !d) return null
  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try { await fn(); if (done) toast(done) } catch (e) { toast(errText(e)) }
    setBusy(''); load()
  }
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
    <section className="pane-section bc" aria-label="Computer" data-testid="bot-computer">
      <div className="bset-block">
        <h3 className="pane-title">Computer</h3>
        {s.paused && (
          <Banner kind="warn">Paused: this Bot reached {PAUSE[s.paused.reason]}. {s.paused.reason === 'disk' ? 'Free some space or wipe its computer.' : 'It resumes tomorrow.'}{' '}
            <Button size="sm" variant="secondary" loading={busy === 'resume'} onClick={() => void act('resume', () => saveComputer(agentId, { resume: true }), 'Resumed')}>Resume now</Button></Banner>
        )}
        <Field label="Runs on">{(id) => (
          <Select id={id} label="Runs on" value={d.hostId} options={hostOptions} onChange={(v) => void act('host', () => saveComputer(agentId, { hostId: v }), 'Saved')} />
        )}</Field>
        {host && !host.server && <p className="hint">{host.reason}</p>}
        {host && host.canHost && <div className="row gap"><span className="hint">{host.alwaysOn ? `${host.label} is marked always on.` : `${host.label} is not marked always on.`}</span>
          <Button size="sm" variant="ghost" onClick={() => void act('on', () => setAlwaysOn(host.id, !host.alwaysOn))}>{host.alwaysOn ? 'Unmark' : 'Mark always on'}</Button></div>}
        <div className="bset-row"><div><strong>Folder</strong><span className="hint mono bc-path" data-testid="bc-path">{st.home}</span></div></div>
        <div className="bset-row"><div><strong>Isolation</strong><span className="hint">{st.isolation === 'sandbox' ? 'Your files and Tabs data are hidden from its commands' : 'Command rules only: its commands can see this computer'}</span></div></div>
        <div className="bset-row bc-disk"><div><strong>Disk</strong><span className="hint">{st.diskMb} MB of {st.quotaMb} MB</span></div>
          <div className="bc-bar" role="progressbar" aria-label="Disk used" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className={pct > 85 ? 'bc-bar-fill warn' : 'bc-bar-fill'} style={{ width: `${pct}%` }} /></div></div>
        <div className="bset-row"><div><strong>Running now</strong>
          {st.processes.length === 0 ? <span className="hint">Nothing</span> : st.processes.map((p) => <span key={p.id} className="hint mono truncate" title={p.command}>{p.command} · {formatRelative(p.startedAt, Date.now())}</span>)}</div>
          <div className="row gap bc-btns">
            <Button size="sm" variant="secondary" loading={busy === 'stop'} disabled={st.processes.length === 0} onClick={() => void act('stop', () => stopAllProcs(agentId), 'Stopped')}>Stop all</Button>
            <Button size="sm" variant="danger" loading={busy === 'wipe'} onClick={async () => {
              if (await askConfirm({ title: 'Wipe this Bot\'s computer?', body: 'This deletes everything in its home folder: clones, branches that were not pushed, files and logs. Running processes stop. Its settings and watches stay.', confirmLabel: 'Wipe', danger: true })) void act('wipe', () => wipeComputer(agentId), 'Wiped')
            }}>Wipe</Button></div></div>
      </div>

      <div className="bset-block" data-testid="bot-autonomy">
        <h3 className="pane-title">Autonomy</h3>
        <SegmentedControl label="Autonomy" value={s.autonomy} options={LEVELS} onChange={(v) => void act('autonomy', () => saveComputer(agentId, { autonomy: v }), 'Saved')} />
        <p className="hint">{d.levels[s.autonomy].says}</p>
        <p className="hint">Risky actions always wait for you, however long it takes: pushing to main, sending a message, deleting outside its computer, spending money and using your accounts.</p>
        {num('Daily dollar limit', s.dailyUsd, 'dailyUsd', s.dailyUsd === 0 ? `Off. ${st.spentUsd ? `$${st.spentUsd.toFixed(2)} so far today.` : 'The Settings limit still applies.'}` : `$${st.spentUsd.toFixed(2)} so far today`)}
        {num('Daily computer time (minutes)', s.dailyMinutes, 'dailyMinutes', `${st.minutesToday} used today`)}
      </div>

      <div className="bset-block" data-testid="bot-waiting">
        <h3 className="pane-title">Waiting on you</h3>
        {d.actions.filter((a) => a.status === 'pending').length === 0 && <p className="hint">Nothing is waiting.</p>}
        {d.actions.filter((a) => a.status === 'pending').map((a) => (
          <div className="bset-row" key={a.id} data-testid={`bc-action-${a.id}`}>
            <div><strong>{a.title}</strong><span className="hint">{a.why}</span><span className="hint mono truncate">{a.command}</span>{a.tainted && <span className="hint">It had read outside content (a watch event) before it asked.</span>}</div>
            <div className="row gap bc-btns"><Button size="sm" variant="primary" loading={busy === a.id} onClick={() => void act(a.id, () => decide(a.id, 'approve'), 'Approved')}>Approve</Button>
              <Button size="sm" variant="secondary" onClick={() => void act(a.id, () => decide(a.id, 'deny'), 'Denied')}>Deny</Button></div>
          </div>))}
      </div>

      <div className="bset-block" data-testid="bot-activity">
        <div className="row gap"><h3 className="pane-title grow">Activity</h3><Button size="sm" variant="secondary" loading={busy === 'digest'} onClick={() => void act('digest', async () => { const r = await postDigestNow(agentId); toast(r.posted ? 'Posted to its chat' : 'Nothing to report yet') })}>Post digest now</Button></div>
        {d.log.length === 0 && <p className="hint">Nothing yet.</p>}
        {d.log.slice(0, 12).map((r) => <div className="bc-log" key={r.id}><span className="hint bc-when">{formatRelative(r.at, Date.now())}</span><span className={r.notable ? '' : 'hint'}>{r.text}</span></div>)}
      </div>
    </section>
  )
}
