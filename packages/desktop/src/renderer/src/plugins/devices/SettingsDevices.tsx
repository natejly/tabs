import type { Device, PairStartResponse, TailscaleStatus } from '@boathouse/protocol'
import { useViewActive } from '../../components/KeepAlive'
import QRCode from 'qrcode'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { deviceKindLabel, pairGate, pairLink } from './devices'
import { formatRelative } from '../../lib/format'
import { Banner, EmptyState, Field, Spinner, useNow } from '../../ui'
import { Sec } from '../../pages/common'
import { rowShown } from '../../pages/settingRow'

export function DevicesPage() {
  const { settings, patchSettings, devMode } = useApp()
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
      <Sec title="Paired devices" setting="devices.paired">
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {note && <Banner onDismiss={() => setNote(null)}>{note}</Banner>}
        {devices && devices.length === 0 && <EmptyState title="No devices yet" />}
        {!devices && !err && <Spinner label="Loading…" />}
        <ul className="plain">
          {(devices ?? []).map((d) => {
            const isBox = settings.agentBox ? settings.agentBox === d.id : d.kind === 'home'
            return (
              <li key={d.id} className="row gap-3">
                <span className={`dot ${d.online ? 'ok' : 'idle'}`} role="img" aria-label={d.online ? 'Online' : 'Offline'} title={d.online ? 'Online' : 'Offline'} />
                <div className="grow stack">
                  <span className="item-title">{d.label}</span>
                  <span className="hint">{d.online ? 'Online' : `Last seen ${formatRelative(d.lastSeen, now)}`}{d.expiresAt ? ` · Expires ${new Date(d.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}</span>
                </div>
                <span className="badge">{deviceKindLabel(d.kind)}</span>
                {devMode && isBox && <span className="badge ok">{settings.agentBox ? 'Agent box' : 'Agent box (default)'}</span>}
                {devMode && d.canRunAgents && d.online && !isBox && (
                  <button className="btn sm" onClick={() => act(() => patchSettings({ agentBox: d.kind === 'home' ? null : d.id }))}>Set as agent box</button>
                )}
                {d.revocable && (revoking === d.id
                  ? <button className="btn sm danger" onClick={() => { setRevoking(null); void act(async () => {
                    const r = await api.revokeDevice(d.id)
                    // The old notification topic is dead now; the phones still paired must subscribe to the new one.
                    if (r.phoneTopicReset && devices?.some((x) => x.kind === 'phone' && x.id !== d.id)) setNote('Notifications were reset so the removed phone stops getting them. Your other phones need to re-subscribe to notifications in the Boathouse app.')
                  }) }} onBlur={() => setRevoking(null)} autoFocus>Really revoke?</button>
                  : <button className="btn sm" onClick={() => setRevoking(d.id)}>Revoke</button>)}
              </li>
            )
          })}
        </ul>
      </Sec>
      <PairDevice setting="devices.pair-phone" />
      <PairWithHome />
      {rowShown('devices.capture', devMode) && <Capture />}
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
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  const gate = pairGate(ts, { checking: local === null, local, canCheck: !!window.desktop.tailscaleStatus, dev: devMode })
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
            <div><button className="btn" disabled={busy} aria-busy={busy} onClick={() => run(async () => setPair(await api.pairStart(url)))}>Show pairing code</button></div>
          )}
          {window.desktop.tailscaleUnserve && (
            <div><button className="btn sm ghost" disabled={busy} onClick={() => run(async () => { setTs(await window.desktop.tailscaleUnserve!()); setPair(null) })}>Turn off access</button></div>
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
        {gate.action === 'serve' && (
          <div className="row gap">
            <button className="btn sm" disabled={busy} aria-busy={busy} onClick={() => run(async () => setTs(await window.desktop.tailscaleServe!()))}>Turn on access</button>
            {devMode && <button className="btn sm ghost" onClick={refresh}>Check again</button>}
          </div>
        )}
      </div>
    )
  }
  return (
    <Sec title="Pair a phone" setting={setting}>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {body()}
    </Sec>
  )
}

function PairWithHome() {
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const go = async () => {
    setBusy(true); setMsg(null)
    try {
      const r = await window.desktop.pairWithHome!({ url: url.trim(), code: code.trim() })
      setMsg(r.ok ? { kind: 'ok', text: `Paired. Restart Boathouse to switch to ${url.trim()}.` } : { kind: 'error', text: errText(r.error ?? 'Pairing failed') })
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }) } finally { setBusy(false) }
  }
  return (
    <Sec title="Pair this computer with a home device" setting="devices.pair-home">
      <p className="hint">Connects this Mac to a Boathouse on another computer.</p>
      <Field label="Home address">{(id) => <input id={id} value={url} placeholder="https://home.tailnet.ts.net" onChange={(e) => setUrl(e.target.value)} />}</Field>
      <Field label="Pairing code">{(id) => <input id={id} value={code} inputMode="numeric" maxLength={6} placeholder="123456" onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}</Field>
      <div className="row gap">
        <button className="btn" disabled={busy || !url.trim() || code.length !== 6} aria-busy={busy} onClick={go}>Pair</button>
      </div>
      {msg && (msg.kind === 'ok' ? <span className="hint" role="status">{msg.text}</span> : <div className="error-text" role="alert">{msg.text}</div>)}
    </Sec>
  )
}

function Capture() {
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
          <span className="hint">Shown once. Paste it into the extension or ~/.boathouse-capture.</span>
          <div><button className="btn sm" onClick={() => { void navigator.clipboard.writeText(token).then(() => setCopied(true)) }}>{copied ? 'Copied' : 'Copy'}</button></div>
        </div>
      )}
      <Field label="Send captures to">{(id) => (
        <select id={id} value={st?.targetAgentId ?? ''} onChange={(e) => void act(() => api.setCaptureTarget(e.target.value))}>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      )}</Field>
      <div className="row gap">
        <button className="btn" onClick={() => void act(async () => { setCopied(false); setToken((await api.captureToken()).token) })}>{st?.paired ? 'Rotate token' : 'Create token'}</button>
        {st?.paired && <button className="btn" onClick={() => void act(async () => { setToken(null); await api.revokeCapture() })}>Revoke</button>}
      </div>
    </Sec>
  )
}
