import type { ComputerCode, LocalComputer, LocalServing } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { Banner, Button, Dialog, Spinner, useNow } from '../../ui'

const WHY: Record<Exclude<LocalServing['state'], 'on'>, string> = {
  'no-tailscale': 'Tailscale is not installed on this computer.',
  'no-address': 'Tailscale has no address yet. Sign in to Tailscale first.',
  'server-down': 'This computer’s own server is not running.',
  off: 'Off. Only this computer can use its server.',
  restart: 'Saved. Restart Tabs to start listening.',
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
        {!s ? 'Checking…' : s.state === 'on'
          ? <>On at <span className="mono">{s.address}</span>{s.reachable ? '' : ' (not reachable from here)'}. Computers you add can run Bots, tools and coding sessions for this server.</>
          : WHY[s.state]}
      </p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {adding && <AddComputerDialog onClose={() => setAdding(false)} />}
    </div>
  )
}

const STUCK_MS = 45_000 // paired but no connection this long: point at `boathouse-daemon status` on that computer
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/**
 * Mints a one-time code (owner grant, no secrets), shows it as a join link (Tabs app) and a command (daemon only), and watches this server's
 * computer list: waiting, then "<name> joined, connecting", then connected. Failures on the other side are printed there by the command.
 */
function AddComputerDialog({ onClose }: { onClose(): void }) {
  const [c, setC] = useState<ComputerCode | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [joined, setJoined] = useState<(LocalComputer & { at: number }) | null>(null)
  const before = useRef<Set<string> | null>(null) // computers already paired when this code was minted
  const watch = !!window.desktop.localComputers

  const mint = useCallback(() => {
    setBusy(true); setErr(null); setJoined(null); before.current = null
    const known = watch ? window.desktop.localComputers!().then((l) => new Set(l.map((x) => x.id))).catch(() => null) : Promise.resolve(null)
    Promise.all([window.desktop.mintComputerCode!(), known])
      .then(([code, ids]) => { before.current = ids; setC(code) })
      .catch((e) => setErr(errText(e)))
      .finally(() => setBusy(false))
  }, [watch])
  useEffect(mint, [mint])

  const connected = !!joined?.online
  useEffect(() => {
    if (!c || !watch || connected) return
    let live = true
    const tick = () => window.desktop.localComputers!().then((l) => {
      if (!live || !before.current) return
      const fresh = l.find((x) => !before.current!.has(x.id))
      if (fresh) setJoined((j) => ({ ...fresh, at: j?.id === fresh.id ? j.at : Date.now() }))
    }).catch(() => {})
    const t = setInterval(tick, 2000)
    return () => { live = false; clearInterval(t) }
  }, [c, watch, connected])

  const now = useNow(1000, !!c && !connected)
  const left = c ? Math.max(0, Math.ceil((c.expiresAt - now) / 1000)) : 0
  const expired = !!c && left === 0 && !joined

  return (
    <Dialog title="Add a computer" size="md" onClose={onClose} footer={connected
      ? <Button variant="primary" onClick={onClose}>Done</Button>
      : <><Button variant="ghost" onClick={onClose}>Close</Button><Button variant={expired ? 'primary' : 'secondary'} disabled={busy} loading={busy} onClick={mint}>New code</Button></>}>
      <div className="stack gap">
        {err && <Banner kind="error" onRetry={mint} busy={busy}>{err}</Banner>}
        {!c && busy && <div className="pair-status"><Spinner /> Getting a code…</div>}
        {c && !expired && (
          <>
            <CopyBox key={`l${c.code}`} label="Tabs app on the other computer" text={c.link} hint="Click the link there, or paste it in Settings > Serving > Pair a new server." />
            <CopyBox key={`c${c.code}`} label="Or a terminal there, no app needed" text={c.command} />
            {!joined && <span className="hint tnum">Works once · expires in {mmss(left)}</span>}
            {watch && <JoinStatus joined={joined} now={now} />}
          </>
        )}
        {expired && <Banner kind="warn">This code expired before a computer used it. Get a new code.</Banner>}
        {!connected && (
          <>
            <p className="hint">First time using the terminal command on that computer? It needs Node 22 and a copy of the Tabs code with <span className="mono">pnpm install</span> done. In that folder, run <span className="mono">./bin/boathouse-daemon install-cli</span> once.</p>
            <p className="hint">The code gives that computer full control of this server, like you. Only use it on a computer you own.</p>
          </>
        )}
      </div>
    </Dialog>
  )
}

/** A label, the text in a mono box, and one-click copy. Keyed by the code, so a new code resets "Copied". */
function CopyBox({ label, text, hint }: { label: string; text: string; hint?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => { void navigator.clipboard.writeText(text).then(() => setCopied(true)).catch(() => {}) }
  return (
    <div className="stack gap-1" role="group" aria-label={label}>
      <span className="hint">{label}</span>
      <div className="cmd-box">
        <code className="cmd-text">{text}</code>
        <Button size="sm" icon="copy" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      {hint && <span className="hint">{hint}</span>}
    </div>
  )
}

function JoinStatus({ joined, now }: { joined: (LocalComputer & { at: number }) | null; now: number }) {
  if (!joined) return <div className="pair-status" role="status"><Spinner label="Waiting" /> Waiting for the other computer…</div>
  if (joined.online) return <div className="pair-status" role="status"><span className="dot ok" aria-hidden /> <span><strong>{joined.label}</strong> is connected. It can now run tools for this server.</span></div>
  if (now - joined.at > STUCK_MS) return (
    <Banner kind="warn"><strong>{joined.label}</strong> paired but has not connected. On that computer, <span className="mono">boathouse-daemon status</span> says why.</Banner>
  )
  return <div className="pair-status" role="status"><Spinner label="Connecting" /> <span><strong>{joined.label}</strong> paired. Waiting for it to connect…</span></div>
}
