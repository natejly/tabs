import { LOAD_WEIGHT_LABELS, LOAD_WEIGHTS, PAIR_SCOPE_LABELS, type CommandsSetting, type Device, type PairStartResponse, type TailscaleStatus } from '@boathouse/protocol'
import QRCode from 'qrcode'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, getConnection } from '../../api'
import { useApp } from '../../context'
import { commandsChoices, commandsNote, deviceKindLabel, grantLabel, hostOf, pairedText, pairGate, pairLink, portOf, removeMachineState, runOnOf, runOnPatch, type RunOnValue } from './devices'
import { formatRelative } from '../../lib/format'
import { askConfirm, Banner, EmptyState, Field, Spinner, Switch, useNow, Button } from '../../ui'
import { Sec } from '../../pages/common'
import { JoinWithLink } from './JoinNodes'
import { useViewActive } from '../../components/KeepAlive'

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
  const load = useCallback(() => { api.devices().then((d) => { setDevices(d); setErr(null) }).catch((e) => setErr(errText(e))) }, [])
  const viewActive = useViewActive()
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(load, 15_000); return () => clearInterval(t) }, [load, viewActive])
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); load() } catch (e) { setErr(errText(e)) } }
  return (
    <>
      <Sec title="This server" setting="devices.server">
        <Field label="Name">{(id) => (<>
          <input id={id} value={nameDraft} placeholder={instance?.hostname || 'Computer name'} maxLength={60} onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => { if (nameDraft.trim() !== settings.instanceName) void act(() => patchSettings({ instanceName: nameDraft.trim() })) }} />
          <span className="hint desc">What Tabs calls the computer that runs it. Leave it blank to use {instance?.hostname || 'its own name'}.</span>
        </>)}</Field>
        <Field label="Run work on">{(id) => (<>
          <select id={id} value={runOnOf(settings, 'auto')} onChange={(e) => { const p = runOnPatch(e.target.value as RunOnValue); void act(() => patchSettings({ agentBox: p.agentBox, runOn: p.runOn ?? 'auto' })) }}>
            <option value="auto">Auto</option><option value="cloud">Cloud</option><option value="local">Local</option>
            {devices?.filter((d) => d.canRunAgents && d.kind !== 'phone').map((d) => <option key={d.id} value={`machine:${d.id}`}>{d.label}</option>)}
          </select>
          <span className="hint desc">Where Bots run commands and files when they don't pick a computer. Auto uses the cloud computer, and the local one only when a task needs it. A Bot can choose its own in its settings.</span>
        </>)}</Field>
      </Sec>
      <Sec title="Load balancing (unverified)" setting="devices.load-balancing">
        <Switch checked={settings.loadBalancing} label="Spread new coding sessions across computers" showLabel onChange={(on) => void act(() => patchSettings({ loadBalancing: on }))} />
        <span className="hint desc">Off by default. With two or more connected computers that have the same project, a new session you start without choosing a computer goes to the one with the most free processor and memory. A computer that is nearly out of memory or busy, or whose load report is old, is skipped.</span>
        {settings.loadBalancing && devices?.filter((d) => d.canRunAgents && d.kind !== 'phone').map((d) => (
          <Field key={d.id} label={d.label}>{(id) => (
            <select id={id} value={settings.loadWeights[d.id] ?? 'normal'} onChange={(e) => void act(() => patchSettings({ loadWeights: { ...settings.loadWeights, [d.id]: e.target.value as (typeof LOAD_WEIGHTS)[number] } }))}>
              {LOAD_WEIGHTS.map((w) => <option key={w} value={w}>{LOAD_WEIGHT_LABELS[w]}</option>)}
            </select>
          )}</Field>
        ))}
      </Sec>
      <Sec title="Paired devices" setting="devices.paired">
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {note && <Banner onDismiss={() => setNote(null)}>{note}</Banner>}
        {devices && devices.length === 0 && <EmptyState title="No devices yet" desc="Pair your phone to get Bots in your pocket." action={<Button onClick={() => document.getElementById('pair-a-phone')?.scrollIntoView({ block: 'start', behavior: 'smooth' })} variant="primary" size="sm">Pair a phone</Button>} />}
        {!devices && !err && <Spinner label="Loading…" />}
        {!!devices?.length && <ul className="plain">
          {devices.map((d) => {
            const choices = d.commands ? commandsChoices(d) : []
            return (
              <li key={d.id} className="row gap-3">
                <span className={`dot ${d.online ? 'ok' : 'idle'}`} role="img" aria-label={d.online ? 'Online' : 'Offline'} title={d.online ? 'Online' : 'Offline'} />
                <div className="grow stack">
                  {renaming?.id === d.id
                    ? <input autoFocus aria-label={`Name for ${d.label}`} value={renaming.text} maxLength={60} onChange={(e) => setRenaming({ id: d.id, text: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); if (e.key === 'Enter') { const text = renaming.text; setRenaming(null); void act(() => api.renameDevice(d.id, text.trim() || null)) } }}
                      onBlur={() => setRenaming(null)} />
                    : <span className="item-title">{d.label}</span>}
                  <span className="hint">{d.online ? 'Online' : `Last seen ${formatRelative(d.lastSeen, now)}`}{d.expiresAt ? ` · Expires ${new Date(d.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}{d.addedBy ? ` · Added by ${d.addedBy}` : ''}</span>
                  {d.commands && (
                    <label className="row gap-2 hint">Commands on {d.label}
                      <select aria-label={`Commands on ${d.label}`} value={d.commands.setting} onChange={(e) => void act(() => api.setDeviceCommands(d.id, e.target.value as CommandsSetting))}>
                        {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select>
                    </label>
                  )}
                  {d.commands && <span className="hint">{commandsNote(d)}</span>}
                </div>
                {d.kind !== 'phone' && (
                  <span title="Lets tasks that run on this computer use secrets you saved">
                    <Switch checked={d.secrets === true} disabled={d.kind === 'home'} label="Can use saved secrets" showLabel onChange={(on) => void act(() => api.setDeviceSecrets(d.id, on))} />
                  </span>
                )}
                <Button onClick={() => setRenaming({ id: d.id, text: d.label })} size="sm" variant="ghost">Rename</Button>
                {d.cloud && <span className="badge ok" title="The computer the server runs on: where Bots run work by default">Cloud</span>}
                {d.local && <span className="badge" title="Where you are using Tabs now">Local</span>}
                <span className="badge">{deviceKindLabel(d.kind)}</span>
                {grantLabel(d.grant) && <span className={`badge${d.grant === 'owner' ? ' ok' : ''}`} title={d.grant === 'owner' ? 'Acts as you: can change settings, secrets and skills' : 'Chat and reading; settings, secrets and installs stay on the home computer'}>{grantLabel(d.grant)}</span>}
                {d.scope && <span className="badge" title="This connection reaches only this area of the server">Reaches: {PAIR_SCOPE_LABELS[d.scope]}</span>}
                {removeMachineState(d).show && (
                  <span title={removeMachineState(d).title}>
                    <Button size="sm" disabled={removeMachineState(d).disabled} aria-label={`Remove ${d.label}`} onClick={() => void act(async () => {
                      if (await askConfirm({ title: `Remove ${d.label}?`, body: 'It is offline. This forgets it from the list; it can connect again later if it is still set up.', confirmLabel: 'Remove', danger: true })) await api.removeMachine(d.id)
                    })}>Remove</Button>
                  </span>
                )}
                {d.revocable && (revoking === d.id
                  ? <Button onClick={() => { setRevoking(null); void act(async () => {
                    const r = await api.revokeDevice(d.id)
                    // The old notification topic is dead now; the phones still paired must subscribe to the new one.
                    if (r.phoneTopicReset && devices?.some((x) => x.kind === 'phone' && x.id !== d.id)) setNote('Notifications were reset so the removed phone stops getting them. Your other phones need to re-subscribe to notifications in the Tabs app.')
                  }) }} onBlur={() => setRevoking(null)} autoFocus variant="danger" size="sm">Really revoke?</Button>
                  : <Button onClick={() => setRevoking(d.id)} size="sm">Revoke</Button>)}
              </li>
            )
          })}
        </ul>}
      </Sec>
      <div id="pair-a-phone"><PairDevice /></div>
    </>
  )
}

/** Also used by the first-run wizard. */
export function PairDevice({ setting }: { setting?: string } = {}) {
  const { devMode } = useApp()
  const [local, setLocal] = useState<boolean | null>(null)
  const [ts, setTs] = useState<TailscaleStatus | null>(null)
  const [pair, setPair] = useState<PairStartResponse | null>(null)
  const [qr, setQr] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState<string | null>(null)
  const [port, setPort] = useState('')
  useEffect(() => { void getConnection().then((c) => setPort(portOf(c.url))).catch(() => {}) }, [])
  const refresh = useCallback(() => { window.desktop.tailscaleStatus?.().then(setTs).catch((e) => setErr(errText(e))) }, [])
  useEffect(() => {
    window.desktop.getRemoteServer().then((r) => setLocal(r === null)).catch((e) => setErr(errText(e)))
    refresh()
  }, [refresh])
  const now = useNow(1000, pair !== null)
  const left = pair ? Math.max(0, Math.ceil((pair.expiresAt - now) / 1000)) : 0
  useEffect(() => {
    if (!pair) return
    QRCode.toDataURL(pairLink(pair.url, pair.code), { margin: 1, width: 200 }).then(setQr).catch(() => setQr(''))
  }, [pair])
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); setOk(null); try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  const gate = pairGate(ts, { checking: local === null, local, canCheck: !!window.desktop.tailscaleStatus, dev: devMode, port })
  const body = () => {
    if (gate.action === 'code' && ts?.serveUrl) {
      const url = ts.serveUrl
      return (
        <div className="stack gap">
          {pair && left > 0 ? (
            <>
              {qr && <img src={qr} width={200} height={200} alt="Pairing QR code" />}
              <span className="mono" style={{ fontSize: 32, letterSpacing: 4 }}>{pair.code}</span>
              {devMode && <span className="hint mono">{pair.url}</span>}
              <span className="hint tnum">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
            </>
          ) : (
            <div><Button disabled={busy} loading={busy} onClick={() => run(async () => setPair(await api.pairStart(url)))}>Show pairing code</Button></div>
          )}
          {window.desktop.tailscaleUnserve && (
            <div><Button disabled={busy} onClick={() => run(async () => { setTs(await window.desktop.tailscaleUnserve!()); setPair(null) })} variant="ghost" size="sm">Turn off access</Button></div>
          )}
        </div>
      )
    }
    return (
      <div className="stack gap">
        {gate.text && <p className="hint">{gate.text}</p>}
        {gate.command && <code className="mono">{gate.command}</code>}
        {gate.action === 'serve' && ts?.enableUrl && (
          <p className="hint">Tailscale needs Serve turned on for your tailnet.{' '}
            <a href={ts.enableUrl} onClick={(e) => { e.preventDefault(); void window.desktop.openExternal(ts.enableUrl!).catch(() => {}) }}>Turn it on</a>
          </p>
        )}
        {gate.recheck && <div className="row gap"><Button onClick={refresh} variant="ghost" size="sm">Check again</Button></div>}
        {gate.action === 'serve' && (
          <div className="row gap">
            <Button disabled={busy} loading={busy} onClick={() => run(async () => {
              const next = await window.desktop.tailscaleServe!()
              setTs(next)
              if (!next.serveUrl) throw new Error('Access did not turn on. Make sure the private-network app is running and signed in, then try again.')
              setOk('Access is on. Show a pairing code, then scan it with your phone.')
            })} size="sm">{busy ? 'Turning on…' : 'Turn on access'}</Button>
            <Button onClick={refresh} variant="ghost" size="sm">Check again</Button>
          </div>
        )}
      </div>
    )
  }
  return (
    <Sec title="Pair a phone" setting={setting}>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {ok && <p className="hint" role="status">{ok}</p>}
      {body()}
    </Sec>
  )
}

export function PairWithHome() {
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const go = async () => {
    setBusy(true); setMsg(null)
    try {
      const r = await window.desktop.pairWithHome!({ url: url.trim(), code: code.trim() })
      setMsg(r.ok ? { kind: 'ok', text: pairedText(hostOf(url.trim()), r.grant, r.secrets) } : { kind: 'error', text: errText(r.error ?? 'Pairing failed') })
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }) } finally { setBusy(false) }
  }
  return (
    <Sec title="Connect to another Tabs" setting="devices.pair-home">
      <p className="hint">Use a Tabs that runs on another computer.</p>
      <Field label="Its address">{(id) => <input id={id} value={url} placeholder="https://my-server.example.com" onChange={(e) => setUrl(e.target.value)} />}</Field>
      <Field label="Pairing code">{(id) => <input id={id} value={code} inputMode="numeric" maxLength={8} placeholder="123456" onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}</Field>
      <div className="row gap">
        <Button disabled={busy || !url.trim() || code.length !== 6 && code.length !== 8} loading={busy} onClick={go}>Pair</Button>
      </div>
      {msg && (msg.kind === 'ok' ? <span className="hint" role="status">{msg.text}</span> : <div className="error-text" role="alert">{msg.text}</div>)}
      {window.desktop.joinNodes && <JoinWithLink onDone={() => {}} />}
    </Sec>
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
      <p className="hint">{st?.paired ? `Active since ${new Date(st.createdAt ?? 0).toLocaleDateString()}.` : 'Not set up.'} The token can only send captures. Install steps are in clients/README.md.</p>
      {token && (
        <div className="stack gap">
          <code className="mono">{token}</code>
          <span className="hint">Shown once. Paste it into ~/.boathouse-capture.</span>
          <div><Button onClick={() => { void navigator.clipboard.writeText(token).then(() => setCopied(true)) }} size="sm">{copied ? 'Copied' : 'Copy'}</Button></div>
        </div>
      )}
      <Field label="Send captures to">{(id) => (
        <select id={id} value={st?.targetAgentId ?? ''} onChange={(e) => void act(() => api.setCaptureTarget(e.target.value))}>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      )}</Field>
      <div className="row gap">
        <Button onClick={() => void act(async () => { setCopied(false); setToken((await api.captureToken()).token) })}>{st?.paired ? 'Rotate token' : 'Create token'}</Button>
        {st?.paired && <Button onClick={() => void act(async () => { setToken(null); await api.revokeCapture() })}>Revoke</Button>}
      </div>
    </Sec>
  )
}
