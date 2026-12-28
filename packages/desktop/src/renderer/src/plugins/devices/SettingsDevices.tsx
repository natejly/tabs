import { LOAD_WEIGHT_LABELS, LOAD_WEIGHTS, PAIR_SCOPE_LABELS, type BindStatus, type CommandsSetting, type Device, type JoinResult, type PairStartResponse, type TailscaleStatus } from '@tabs/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText, getConnection } from '../../api'
import { useApp } from '../../context'
import { backText, codeDigits, commandsChoices, commandsNote, deviceKindLabel, grantLabel, hostOf, pairedText, pairGate, pairInput, pairLink, phoneReach, portOf, removeMachineState, runOnOf, runOnPatch, type RunOnValue } from './devices'
import { formatRelative } from '../../lib/format'
import { askConfirm, Banner, Dialog, EmptyState, Field, Spinner, Switch, useNow, Button } from '../../ui'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { AddPhoneDialog, JoinResults } from './JoinNodes'
import { pairQr } from './qr'
import { useViewActive } from '../../components/KeepAlive'
import { t, localeTag } from '../../../../shared/i18n'
import { dayText } from '../../lib/timeFormat'

export function DevicesPage() {
  const { settings, patchSettings, instance } = useApp()
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null)
  const [nameDraft, setNameDraft] = useState(instance?.name ?? '')
  useEffect(() => { if (instance) setNameDraft(settings.instanceName || '') }, [instance, settings.instanceName])
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)
  const now = useNow(30_000)
  const [addPhone, setAddPhone] = useState(false)
  const load = useCallback(() => { api.devices().then((d) => { setDevices(d); setErr(null) }).catch((e) => setErr(errText(e))) }, [])
  const viewActive = useViewActive()
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(load, 15_000); return () => clearInterval(t) }, [load, viewActive])
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); load() } catch (e) { setErr(errText(e)) } }
  return (
    <>
      <Sec title={t('Server settings')} setting="devices.server">
        <Field label={t('Name')}>{(id) => (<>
          <input id={id} value={nameDraft} placeholder={instance?.hostname || t('Computer name')} maxLength={60} onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => { if (nameDraft.trim() !== settings.instanceName) void act(() => patchSettings({ instanceName: nameDraft.trim() })) }} />
          <span className="hint desc">{t('What Tabs calls this server. Blank uses the computer\'s own name.')}</span>
        </>)}</Field>
        <Field label={t('Run work on')}>{(id) => (<>
          <select id={id} value={runOnOf(settings, 'auto')} onChange={(e) => { const p = runOnPatch(e.target.value as RunOnValue); void act(() => patchSettings({ agentBox: p.agentBox, runOn: p.runOn ?? 'auto' })) }}>
            <option value="auto">{t('Auto')}</option><option value="cloud">{t('Cloud')}</option><option value="local">{t('Local')}</option>
            {devices?.filter((d) => d.canRunAgents && d.kind !== 'phone').map((d) => <option key={d.id} value={`machine:${d.id}`}>{d.label}</option>)}
          </select>
          <span className="hint desc">{t('Where Bots run commands and files when they don\'t pick a computer.')}</span>
        </>)}</Field>
      </Sec>
      <Sec title={t('Paired devices')} setting="devices.paired" actions={<Button size="sm" icon="plus" onClick={() => setAddPhone(true)}>{t('Add a phone')}</Button>}>
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {note && <Banner onDismiss={() => setNote(null)}>{note}</Banner>}
        {devices && devices.length === 0 && <EmptyState title={t('No devices yet')} desc={t('Add your phone to get Bots in your pocket.')} />}
        {!devices && !err && <Spinner label={t('Loading…')} />}
        {!!devices?.length && <ul className="plain device-list">
          {devices.map((d) => {
            const choices = d.commands ? commandsChoices(d) : []
            return (
              <li key={d.id} className="stack gap-3">
                <div className="row gap-3 wrap">
                  <span className={`dot ${d.online ? 'ok' : 'idle'}`} role="img" aria-label={d.online ? t('Online') : t('Offline')} title={d.online ? t('Online') : t('Offline')} />
                  <div className="grow stack">
                    {renaming?.id === d.id
                      ? <input autoFocus aria-label={`Name for ${d.label}`} value={renaming.text} maxLength={60} onChange={(e) => setRenaming({ id: d.id, text: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); if (e.key === 'Enter') { const text = renaming.text; setRenaming(null); void act(() => api.renameDevice(d.id, text.trim() || null)) } }}
                        onBlur={() => setRenaming(null)} />
                      : <span className="item-title">{d.label}</span>}
                    <span className="hint">{d.online ? t('Online') : `Last seen ${formatRelative(d.lastSeen, now)}`}{d.expiresAt ? ` · Expires ${dayText(d.expiresAt, { month: 'short', day: 'numeric' })}` : ''}{d.addedBy ? ` · Added by ${d.addedBy}` : ''}</span>
                  </div>
                  <div className="row gap wrap">
                    {d.cloud && <span className="badge ok" title={t('The computer the server runs on: where Bots run work by default')}>{t('Cloud')}</span>}
                    {d.local && <span className="badge" title={t('Where you are using Tabs now')}>{t('Local')}</span>}
                    <span className="badge">{deviceKindLabel(d.kind)}</span>
                    {grantLabel(d.grant) && <span className={`badge${d.grant === 'owner' ? ' ok' : ''}`} title={d.grant === 'owner' ? t('Acts as you: can change settings, secrets and skills') : t('Chat and reading; settings, secrets and installs stay on the home computer')}>{grantLabel(d.grant)}</span>}
                    {d.scope && <span className="badge" title={t('This connection reaches only this area of the server')}>{t('Reaches: {v0}', { v0: PAIR_SCOPE_LABELS[d.scope] })}</span>}
                  </div>
                  <div className="row gap">
                    <Button onClick={() => setRenaming({ id: d.id, text: d.label })} size="sm" variant="ghost">{t('Rename')}</Button>
                    {removeMachineState(d).show && (
                      <span title={removeMachineState(d).title}>
                        <Button size="sm" disabled={removeMachineState(d).disabled} aria-label={`Remove ${d.label}`} onClick={() => void act(async () => {
                          if (await askConfirm({ title: `Remove ${d.label}?`, body: 'It is offline. This forgets it from the list; it can connect again later if it is still set up.', confirmLabel: t('Remove'), danger: true })) await api.removeMachine(d.id)
                        })}>{t('Remove')}</Button>
                      </span>
                    )}
                    {d.revocable && (revoking === d.id
                      ? <Button onClick={() => { setRevoking(null); void act(async () => {
                        const r = await api.revokeDevice(d.id)
                        window.dispatchEvent(new Event('boathouse:bind')) // the app hears it at once, so nothing goes on here for that computer
                        // The old notification topic is dead now; the phones still paired must subscribe to the new one.
                        if (r.phoneTopicReset && devices?.some((x) => x.kind === 'phone' && x.id !== d.id)) setNote('Notifications were reset so the removed phone stops getting them. Your other phones need to re-subscribe to notifications in the Tabs app.')
                      }) }} onBlur={() => setRevoking(null)} autoFocus variant="danger" size="sm">{t('Really revoke?')}</Button>
                      : <Button onClick={() => setRevoking(d.id)} size="sm">{t('Revoke')}</Button>)}
                  </div>
                </div>
                {d.commands && (
                  <SettingRow label={t('Commands')} desc={commandsNote(d)}>
                    <select aria-label={`Commands on ${d.label}`} value={d.commands.setting} onChange={(e) => void act(() => api.setDeviceCommands(d.id, e.target.value as CommandsSetting))}>
                      {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </SettingRow>
                )}
                {d.kind !== 'phone' && (
                  <SettingRow label={t('Can use saved secrets')}>
                    <span title={t('Lets tasks that run on this computer use secrets you saved')}>
                      <Switch checked={d.secrets === true} disabled={d.kind === 'home' || d.scope === 'runner'} label={t('Can use saved secrets')} onChange={(on) => void act(() => api.setDeviceSecrets(d.id, on))} />
                    </span>
                  </SettingRow>
                )}
              </li>
            )
          })}
        </ul>}
      </Sec>
      {addPhone && (window.desktop.mintJoinBundle
        ? <AddPhoneDialog onClose={() => { setAddPhone(false); load() }}>{(again, typing) => <PairDevice typed auto={typing} onOpen={again} />}</AddPhoneDialog>
        : <Dialog title={t('Add a phone')} size="md" onClose={() => { setAddPhone(false); load() }}><PairDevice title={t('Pairing code')} /></Dialog>)}
    </>
  )
}

/** Settings > Serving > More: new coding sessions go to the least busy computer. */
export function LoadBalancing() {
  const { settings, patchSettings } = useApp()
  const [devices, setDevices] = useState<Device[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (settings.loadBalancing) api.devices().then(setDevices).catch((e) => setErr(errText(e))) }, [settings.loadBalancing])
  const save = (patch: Parameters<typeof patchSettings>[0]) => { setErr(null); patchSettings(patch).catch((e) => setErr(errText(e))) }
  return (
    <Sec title={t('Load balancing')} setting="devices.load-balancing">
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <SettingRow label={t('Spread sessions across computers')} desc={t('New sessions go to the least busy computer that has the project.')}>
        <Switch checked={settings.loadBalancing} label={t('Spread sessions across computers')} onChange={(on) => save({ loadBalancing: on })} />
      </SettingRow>
      {settings.loadBalancing && devices.filter((d) => d.canRunAgents && d.kind !== 'phone').map((d) => (
        <Field key={d.id} label={d.label}>{(id) => (
          <select id={id} value={settings.loadWeights[d.id] ?? 'normal'} onChange={(e) => save({ loadWeights: { ...settings.loadWeights, [d.id]: e.target.value as (typeof LOAD_WEIGHTS)[number] } })}>
            {LOAD_WEIGHTS.map((w) => <option key={w} value={w}>{LOAD_WEIGHT_LABELS[w]}</option>)}
          </select>
        )}</Field>
      ))}
    </Sec>
  )
}

/** Also used by the first-run wizard. `onOpen`: a phone can reach this computer from now on. `typed`: inside a dialog that shows its own QR code, so only the code and address to type. `auto`: the owner asked for a code already, so it is made without another press. */
export function PairDevice({ setting, title, onOpen, typed, auto }: { setting?: string; title?: string; onOpen?(): void; typed?: boolean; auto?: boolean } = {}) {
  const { devMode } = useApp()
  const [local, setLocal] = useState<boolean | null>(null)
  const [ts, setTs] = useState<TailscaleStatus | null>(null)
  const [bind, setBind] = useState<BindStatus | null>(null)
  const [pair, setPair] = useState<PairStartResponse | null>(null)
  const [qr, setQr] = useState<{ src: string; size: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState<string | null>(null)
  const [port, setPort] = useState('')
  useEffect(() => { void getConnection().then((c) => setPort(portOf(c.url))).catch(() => {}) }, [])
  const refresh = useCallback(() => {
    void api.bind().catch(() => null).then((b) => { setBind(b); return window.desktop.tailscaleStatus?.().then(setTs) }).catch((e) => setErr(errText(e)))
  }, [])
  useEffect(() => {
    window.desktop.getRemoteServer().then((r) => setLocal(r === null)).catch((e) => setErr(errText(e)))
    refresh()
  }, [refresh])
  const now = useNow(1000, pair !== null)
  const left = pair ? Math.max(0, Math.ceil((pair.expiresAt - now) / 1000)) : 0
  useEffect(() => {
    if (!pair || typed) return
    pairQr(pairLink(pair.url, pair.code)).then(setQr).catch(() => setQr(null))
  }, [pair, typed])
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); setOk(null); try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  const at = phoneReach(ts, bind, port)
  const gate = pairGate(ts, { checking: local === null, local, canCheck: !!window.desktop.tailscaleStatus, dev: devMode, at, noPairs: bind?.autoPair === 'off' })
  const show = () => run(async () => setPair(await api.pairStart(at!)))
  const asked = useRef(false)
  const canShow = gate.action === 'code' && !!at
  useEffect(() => { if (auto && canShow && !asked.current) { asked.current = true; void show() } }, [auto, canShow]) // eslint-disable-line react-hooks/exhaustive-deps -- once
  const openAccess = async () => {
    const ip = (await window.desktop.tailscaleIp?.())?.ip
    if (!ip) throw new Error('This computer has no private address yet. Open the private-network app and sign in, then try again.')
    const b = await api.setBind(ip, true) // pairGate's text above the button says it
    setBind(b)
    window.dispatchEvent(new Event('boathouse:bind')) // the "Let other computers use this server" row shows the same switch
    if (b.restartRequired) throw new Error(t('Turned on, but not open yet. Tabs tries again every minute.'))
    if (!phoneReach(null, b, port)) throw new Error('Access did not turn on. Make sure the private-network app is running and signed in, then try again.')
    setOk(t('Access is on.'))
    onOpen?.()
  }
  const body = () => {
    if (gate.action === 'code' && at) {
      return (
        <div className="stack gap">
          {pair && left > 0 ? (
            <>
              {qr && !typed && <img src={qr.src} width={qr.size} height={qr.size} alt={t('Pairing QR code')} />}
              {typed && <p className="hint">{t('In the Tabs app on your phone, choose Enter a code instead, then type both of these.')}</p>}
              <span className="mono" style={{ fontSize: 32, letterSpacing: 4 }}>{pair.code}</span>
              <span className="mono">{pair.url}</span>
              {typed && pair.grant === 'device' && <p className="hint">{t('This code gives the phone limited access to this server: chat and reading. The QR code gives it full control of every server listed there.')}</p>}
              <span className="hint tnum">{t('Expires in {v0}:{v1}', { v0: Math.floor(left / 60), v1: String(left % 60).padStart(2, '0') })}</span>
            </>
          ) : (
            <div><Button disabled={busy} loading={busy} onClick={() => void show()}>{t('Show pairing code')}</Button></div>
          )}
          {ts?.serveUrl && window.desktop.tailscaleUnserve && (
            <div><Button disabled={busy} onClick={() => run(async () => { setTs(await window.desktop.tailscaleUnserve!()); setPair(null) })} variant="ghost" size="sm">{t('Turn off access')}</Button></div>
          )}
        </div>
      )
    }
    return (
      <div className="stack gap">
        {gate.text && <p className="hint">{gate.text}</p>}
        {gate.recheck && <div className="row gap"><Button onClick={refresh} variant="ghost" size="sm">{t('Check again')}</Button></div>}
        {gate.action === 'open' && (
          <div className="row gap">
            <Button disabled={busy} loading={busy} onClick={() => run(openAccess)} size="sm">{busy ? t('Turning on…') : t('Turn on access')}</Button>
            <Button onClick={refresh} variant="ghost" size="sm">{t('Check again')}</Button>
          </div>
        )}
      </div>
    )
  }
  const all = (
    <>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {ok && <p className="hint" role="status">{ok}</p>}
      {body()}
    </>
  )
  return typed ? <div className="stack gap">{all}</div> : <Sec title={title ?? t('Pair a phone')} setting={setting}>{all}</Sec>
}

/** Pairs with one server and says what came of it. No code: a computer on the owner's Tailscale that pairs without one. */
export async function pairAndTell(to: string, code: string | null, name = hostOf(to)): Promise<{ kind: 'ok' | 'error'; text: string } | null> {
  try {
    const r = await window.desktop.pairWithHome!({ url: to, ...(code === null ? {} : { code }) })
    if (!r.ok && r.error === 'Cancelled') return null // they said no in the confirmation: not an error
    return r.ok ? { kind: 'ok', text: `${pairedText(name, r.grant, r.secrets)}${r.back ? ` ${backText(name, r.back)}` : ''}` } : { kind: 'error', text: errText(r.error ?? 'Pairing failed') }
  } catch (e) { return { kind: 'error', text: errText(e) } }
}

/** Sets up the other direction with a computer this one is already paired with, and says what came of it. */
export async function pairBackAndTell(backendId: string, name: string): Promise<{ kind: 'ok' | 'error'; text: string } | null> {
  try {
    const back = await window.desktop.pairBack!(backendId)
    if (back === 'cancelled') return null // they said no in the confirmation: not an error
    return { kind: back === 'both' || back === 'asked' || back === 'waiting' ? 'ok' : 'error', text: backText(name, back) }
  } catch (e) { return { kind: 'error', text: errText(e) } }
}

/** "Pair another computer": one box for its address, a join link or the pasted terminal command, and the code when the box does not carry one. `at`: an address to start from. */
export function PairWithHome({ at = '' }: { at?: string }) {
  const [url, setUrl] = useState(at)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [joined, setJoined] = useState<JoinResult[] | null>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const given = pairInput(url), link = 'link' in given ? given.link : null
  const done = msg?.kind === 'ok' || !!joined?.some((r) => r.ok) // the code is used up: pressing again could only fail
  const ready = !done && !!url.trim() && (!!link || code.length === 6 || code.length === 8)
  const take = (v: string) => {
    const g = pairInput(v)
    setMsg(null); setJoined(null)
    if ('link' in g || g.url === v.trim()) return setUrl(v)
    setUrl(g.url) // a pasted command or pair link: what it says goes in the fields, for the owner to read
    if (g.code) setCode(g.code); else codeRef.current?.focus()
  }
  const go = async () => {
    if (!ready || busy) return
    setBusy(true); setMsg(null); setJoined(null)
    if (!link) setMsg(await pairAndTell(url.trim(), code))
    else try {
      const r = await window.desktop.joinNodes!(link)
      if (r.results) setJoined(r.results)
      else if (r.error !== 'Cancelled') setMsg({ kind: 'error', text: errText(r.error ?? 'Could not join') })
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }) }
    setBusy(false)
  }
  useEffect(() => { if (at) codeRef.current?.focus() }, [at])
  const enter = (e: { key: string }) => { if (e.key === 'Enter') void go() }
  const error = msg?.kind === 'error' ? msg.text : undefined
  return (
    <div className="stack gap">
      <p className="hint">{t('On the other computer, open Settings > Serving, turn on Let other computers use this server, then press Add a computer. Paste its link here, or type its address and code.')}</p>
      <Field label={t('Its address or link')} error={link ? error : undefined}>{(id) => <input id={id} value={url} placeholder={t('http://100.x.y.z:4000 or https://…')} autoComplete="off" spellCheck={false} onKeyDown={enter} onChange={(e) => take(e.target.value)} />}</Field>
      {!link && <Field label={t('Pairing code')} error={error}>{(id) => <input id={id} ref={codeRef} value={code} inputMode="numeric" autoComplete="off" placeholder="12345678" onKeyDown={enter} onChange={(e) => { setMsg(null); setCode(codeDigits(e.target.value)) }} />}</Field>}
      {msg?.kind === 'ok' && <span className="hint" role="status">{msg.text}</span>}
      {joined && <JoinResults results={joined} {...(window.desktop.pairBack ? { onBack: pairBackAndTell } : {})} />}
      <div className="row gap end">
        <Button variant="primary" disabled={busy || !ready} loading={busy} onClick={() => void go()}>{link ? t('Join') : t('Pair')}</Button>
      </div>
    </div>
  )
}

/** Dev > Server: the capture token for the Mac helper. */
export function CaptureSection() {
  const { agents } = useApp()
  const [st, setSt] = useState<Awaited<ReturnType<typeof api.captureStatus>> | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => { api.captureStatus().then(setSt).catch((e) => setErr(errText(e))) }, [])
  useEffect(load, [load])
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); load() } catch (e) { setErr(errText(e)) } }
  return (
    <Sec title="Browser & Mac capture" setting="devices.capture">
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <p className="hint">{t('{v0} The token can only send captures. Install steps are in clients/README.md.', { v0: st?.paired ? `Active since ${dayText(st.createdAt ?? 0)}.` : 'Not set up.' })}</p>
      {token && (
        <div className="stack gap">
          <code className="mono">{token}</code>
          <span className="hint">{t('Shown once. Paste it into ~/.boathouse-capture.')}</span>
          <div><Button onClick={() => { void navigator.clipboard.writeText(token).then(() => setCopied(true)) }} size="sm">{copied ? t('Copied') : t('Copy')}</Button></div>
        </div>
      )}
      <Field label={t('Send captures to')}>{(id) => (
        <select id={id} value={st?.targetAgentId ?? ''} onChange={(e) => void act(() => api.setCaptureTarget(e.target.value))}>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      )}</Field>
      <div className="row gap">
        <Button onClick={() => void act(async () => { setCopied(false); setToken((await api.captureToken()).token) })}>{st?.paired ? t('Rotate token') : t('Create token')}</Button>
        {st?.paired && <Button onClick={() => void act(async () => { setToken(null); await api.revokeCapture() })}>{t('Revoke')}</Button>}
      </div>
    </Sec>
  )
}
