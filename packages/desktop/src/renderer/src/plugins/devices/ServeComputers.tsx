import type { ComputerCode, LocalServing } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { Banner, Button, Dialog, Spinner, useNow } from '../../ui'

const WHY: Record<LocalServing['state'], string> = {
  'no-tailscale': 'Tailscale is not installed on this computer.',
  'no-address': 'Tailscale has no address yet. Sign in to Tailscale first.',
  'server-down': 'This computer’s own server is not running.',
  off: 'Off. Only this computer can reach its server.',
  restart: 'Saved. Restart Tabs to start listening.',
  on: 'On.',
}

/** "Let other computers use this server": the local server's Tailscale listener, plus a code for another computer's daemon. Always the local server, whichever one is active. */
export function ServeComputers() {
  const [s, setS] = useState<LocalServing | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => { window.desktop.localServing!().then(setS).catch((e) => setErr(errText(e))) }, [])
  useEffect(load, [load])
  const turnOn = () => { setBusy(true); setErr(null); window.desktop.localServe!().then(setS).catch((e) => setErr(errText(e))).finally(() => setBusy(false)) }
  return (
    <div className="stack gap-2">
      <div className="row gap-3">
        <strong>Let other computers use this server</strong>
        {!s && <Spinner />}
        {s && s.state !== 'on' && <Button size="sm" disabled={busy || s.state === 'no-tailscale' || s.state === 'no-address' || s.state === 'server-down'} loading={busy} onClick={turnOn}>Turn on</Button>}
        {s?.state === 'on' && <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding(true)}>Add a computer</Button>}
        <Button size="sm" variant="ghost" onClick={load}>Re-check</Button>
      </div>
      <p className="hint">
        {s ? WHY[s.state] : 'Checking…'}
        {s?.state === 'on' && <> Address <span className="mono">{s.address}</span> · {s.reachable ? 'reachable' : 'not reachable from here'}. Your other computers (a Linux box, say) can then run Bots and tools for this server.</>}
      </p>
      {err && <div className="error-text" role="alert">{err}</div>}
      {adding && <AddComputerDialog onClose={() => setAdding(false)} />}
    </div>
  )
}

/** Mints a one-time code (owner grant, no secrets) and shows the command to run on the other computer. */
function AddComputerDialog({ onClose }: { onClose(): void }) {
  const [c, setC] = useState<ComputerCode | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const mint = useCallback(() => {
    setBusy(true); setErr(null); setCopied(false)
    window.desktop.mintComputerCode!().then(setC).catch((e) => setErr(errText(e))).finally(() => setBusy(false))
  }, [])
  useEffect(mint, [mint])
  const now = useNow(1000, !!c)
  const left = c ? Math.max(0, Math.ceil((c.expiresAt - now) / 1000)) : 0
  const copy = () => { if (c) void navigator.clipboard.writeText(c.command).then(() => setCopied(true)).catch(() => {}) }
  return (
    <Dialog title="Add a computer" size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Done</Button><Button variant="primary" disabled={busy} loading={busy} onClick={mint}>New code</Button></>}>
      <div className="stack gap">
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {!c && busy && <Spinner />}
        {c && (left > 0 ? (
          <>
            <p className="hint">Run this on the other computer. It pairs, starts that computer’s daemon if needed (it offers to install it as a login service), and waits until it is connected. That computer then shows as online here and under “Run on”, and this server can run coding sessions and tools on it.</p>
            <pre className="mono" style={{ userSelect: 'all', whiteSpace: 'pre-wrap' }}>{c.command}</pre>
            <div className="row gap"><Button size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy command'}</Button><span className="hint tnum">Works once · expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span></div>
            <p className="hint">First time on that computer? It needs Node 22 and a copy of the Tabs code (<span className="mono">pnpm install</span> in it). Then, in that folder, run <span className="mono">./bin/boathouse-daemon install-cli</span> once, or use <span className="mono">./bin/boathouse-daemon</span> in place of <span className="mono">boathouse-daemon</span>.</p>
            <p className="hint">The code gives that computer full control of this server, the same as you. Only run it on a computer you own.</p>
          </>
        ) : <p className="hint">This code expired. Get a new code.</p>)}
      </div>
    </Dialog>
  )
}
