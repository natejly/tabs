import type { Device, PairStartResponse, TailscaleStatus } from '@boathouse/protocol'
import QRCode from 'qrcode'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { deviceKindLabel, pairLink } from '../lib/devices'
import { formatRelative } from '../lib/format'
import { Banner, EmptyState, Field, useNow } from '../ui'
import { Sec } from './common'

const PORT = 4000

export function DevicesPage() {
  const { settings, patchSettings } = useApp()
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)
  const now = useNow(30_000)
  const load = useCallback(() => { api.devices().then((d) => { setDevices(d); setErr(null) }).catch((e) => setErr(errText(e))) }, [])
  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t) }, [load])
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); load() } catch (e) { setErr(errText(e)) } }
  return (
    <>
      <Sec title="Devices">
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {devices && devices.length === 0 && <EmptyState title="No devices" />}
        <ul className="plain">
          {(devices ?? []).map((d) => {
            const isBox = settings.agentBox ? settings.agentBox === d.id : d.kind === 'home'
            return (
              <li key={d.id} className="row gap-3">
                <span className={`dot ${d.online ? 'ok' : 'idle'}`} role="img" aria-label={d.online ? 'Online' : 'Offline'} title={d.online ? 'Online' : 'Offline'} />
                <div className="grow stack">
                  <span className="item-title">{d.label}</span>
                  <span className="hint">{d.online ? 'Online' : `Last seen ${formatRelative(d.lastSeen, now)}`}</span>
                </div>
                <span className="badge">{deviceKindLabel(d.kind)}</span>
                {isBox && <span className="badge ok">{settings.agentBox ? 'Agent box' : 'Agent box (default)'}</span>}
                {d.canRunAgents && d.online && !isBox && (
                  <button className="btn sm" onClick={() => act(() => patchSettings({ agentBox: d.kind === 'home' ? null : d.id }))}>Set as agent box</button>
                )}
                {d.revocable && (revoking === d.id
                  ? <button className="btn sm danger" onClick={() => { setRevoking(null); void act(() => api.revokeDevice(d.id)) }} onBlur={() => setRevoking(null)} autoFocus>Really revoke?</button>
                  : <button className="btn sm" onClick={() => setRevoking(d.id)}>Revoke</button>)}
              </li>
            )
          })}
        </ul>
      </Sec>
      <PairDevice />
      <Capture />
      <PairWithHome />
    </>
  )
}

function PairDevice() {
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
  const body = () => {
    if (local === false) return <p className="hint">Pair new devices from your home computer.</p>
    if (!ts) return <p className="hint">{window.desktop.tailscaleStatus ? 'Checking Tailscale…' : 'Pairing is not available here.'}</p>
    if (!ts.installed) return <p className="hint">Install Tailscale on this Mac first.</p>
    if (!ts.connected) return <p className="hint">Open Tailscale and sign in.</p>
    if (ts.funnel) return <Banner kind="error">Funnel is on. Boathouse only pairs over your tailnet. Run `tailscale funnel off`.</Banner>
    if (!ts.serveUrl) {
      return (
        <div className="stack gap">
          <p className="hint">Boathouse is not reachable on your tailnet yet. Or run this in a terminal:</p>
          <code className="mono">tailscale serve --bg {PORT}</code>
          <div className="row gap">
            <button className="btn sm" disabled={busy} aria-busy={busy} onClick={() => run(async () => setTs(await window.desktop.tailscaleServe!()))}>Turn on tailnet access</button>
            <button className="btn sm ghost" onClick={refresh}>Check again</button>
          </div>
        </div>
      )
    }
    const url = ts.serveUrl
    return (
      <div className="stack gap">
        {pair && left > 0 ? (
          <>
            {qr && <img src={qr} width={200} height={200} alt="Pairing QR code" />}
            <span className="mono" style={{ fontSize: 32, letterSpacing: 4 }}>{pair.code}</span>
            <span className="hint mono">{pair.url}</span>
            <span className="hint tnum">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
          </>
        ) : (
          <div><button className="btn" disabled={busy} aria-busy={busy} onClick={() => run(async () => setPair(await api.pairStart(url)))}>Show pairing code</button></div>
        )}
      </div>
    )
  }
  return (
    <Sec title="Pair a device">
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
      setMsg(r.ok ? { kind: 'ok', text: `Paired. Restart Boathouse to switch to ${url.trim()}.` } : { kind: 'error', text: r.error ?? 'Pairing failed' })
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }) } finally { setBusy(false) }
  }
  return (
    <Sec title="Pair this computer with a home device">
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
    <Sec title="Browser & Mac capture">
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
