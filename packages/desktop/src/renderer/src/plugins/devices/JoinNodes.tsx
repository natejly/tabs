import type { JoinBundle, JoinResult } from '@boathouse/protocol'
import QRCode from 'qrcode'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { Banner, Button, Dialog, Field, Spinner, useNow } from '../../ui'
import { hostOf } from '../../lib/backends'

/** "Add a phone": one QR with a one-time code for every reachable node. Codes are minted in main; the renderer only draws the link. */
export function AddPhoneDialog({ onClose }: { onClose(): void }) {
  const [bundle, setBundle] = useState<JoinBundle | null>(null)
  const [qr, setQr] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mint = useCallback(() => {
    setBusy(true); setErr(null)
    window.desktop.mintJoinBundle!().then(setBundle).catch((e) => setErr(errText(e))).finally(() => setBusy(false))
  }, [])
  useEffect(mint, [mint])
  useEffect(() => {
    setQr('')
    if (bundle?.link) QRCode.toDataURL(bundle.link, { margin: 1, width: 240, errorCorrectionLevel: 'L' }).then(setQr).catch(() => setQr(''))
  }, [bundle])
  const now = useNow(1000, !!bundle?.link)
  const left = bundle?.link ? Math.max(0, Math.ceil((bundle.expiresAt - now) / 1000)) : 0
  return (
    <Dialog title="Add a phone" size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Done</Button><Button variant="primary" disabled={busy} loading={busy} onClick={mint}>Refresh codes</Button></>}>
      <div className="stack gap">
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {!bundle && busy && <Spinner />}
        {bundle && !bundle.link && <Banner kind="warn">No server can be reached from a phone yet. Turn on Tailscale access for a server, then try again.</Banner>}
        {bundle?.link && (left > 0 ? (
          <>
            <p className="hint">Scan this with the Tabs app on your phone. It joins every server below in one go.</p>
            {qr && <img src={qr} width={240} height={240} alt="Join QR code" />}
            <span className="hint tnum">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
          </>
        ) : <p className="hint">These codes expired. Refresh to get new ones.</p>)}
        {bundle && (
          <ul className="stack gap-2">
            {bundle.included.map((n) => <li key={n.url}><span className="badge ok">Included</span> {n.name} <span className="hint mono">{hostOf(n.url)}</span></li>)}
            {bundle.skipped.map((n) => <li key={n.name}><span className="badge">Skipped</span> {n.name} <span className="hint">{n.reason}</span></li>)}
          </ul>
        )}
      </div>
    </Dialog>
  )
}

/** Paste a join link on this computer to add every node in it to the server list. */
export function JoinWithLink({ onDone }: { onDone(): void }) {
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [results, setResults] = useState<JoinResult[] | null>(null)
  const go = async () => {
    setBusy(true); setErr(null); setResults(null)
    try {
      const r = await window.desktop.joinNodes!(link.trim())
      if (r.results) { setResults(r.results); onDone() } else setErr(r.error ?? 'Could not join')
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="stack gap">
      <p className="hint">Or paste a join link (boathouse://join…) from that computer's Add a computer screen or <span className="mono">pnpm pair</span>.</p>
      <Field label="Join link">{(id) => <input id={id} value={link} placeholder="boathouse://join?v=1&n=…" onChange={(e) => setLink(e.target.value)} />}</Field>
      <div className="row gap"><Button disabled={busy || !link.trim()} loading={busy} onClick={go}>Join</Button></div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {results && <ul className="stack gap-2">{results.map((r) => <li key={r.url}><span className={`badge ${r.ok ? 'ok' : 'bad'}`}>{r.ok ? 'Joined' : 'Failed'}</span> {r.name}{r.error && <span className="hint"> {errText(r.error)}</span>}</li>)}</ul>}
    </div>
  )
}
