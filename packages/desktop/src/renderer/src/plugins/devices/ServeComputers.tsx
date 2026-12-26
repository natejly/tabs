import type { ComputerCode, LocalComputer, LocalServing } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { Banner, Button, Dialog, Spinner, Switch, useNow } from '../../ui'
import { t } from '../../../../shared/i18n'
import { rich } from '../../lib/i18nRich'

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
  const autoPair = (on: boolean) => { setBusy(true); setErr(null); window.desktop.localAutoPair!(on).then(setS).catch((e) => setErr(errText(e))).finally(() => setBusy(false)) }
  return (
    <div className="stack gap-2">
      <div className="row gap-3">
        <strong>{t('Let other computers use this server')}</strong>
        {!s && <Spinner />}
        {s && s.state !== 'on' && <Button size="sm" disabled={busy || s.state === 'no-tailscale' || s.state === 'no-address' || s.state === 'server-down'} loading={busy} onClick={turnOn}>{t('Turn on')}</Button>}
        {s?.state === 'on' && <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding(true)}>{t('Add a computer')}</Button>}
        <Button size="sm" variant="ghost" onClick={load}>{t('Re-check')}</Button>
      </div>
      <p className="hint">
        {!s ? t('Checking…') : s.state === 'on'
          ? <>{rich('On at <c>{address}</c>', { c: (x) => <span className="mono">{x}</span> }, { address: s.address })}{s.reachable ? '' : ` ${t('(not reachable from here)')}`}. {t('Computers you add can run Bots, tools and coding sessions for this server.')}</>
          : WHY[s.state]}
      </p>
      {s?.state === 'on' && s.autoPair !== undefined && window.desktop.localAutoPair && (
        <>
          <div className="row gap-3">
            <strong>{t('Pair my Tailscale computers without a code')}</strong>
            <Switch label={t('Pair my Tailscale computers without a code')} checked={s.autoPair} disabled={busy} onChange={autoPair} />
          </div>
          <p className="hint">{t('Any computer signed in to your Tailscale account, and any program on it, can then get full control of this server. Phones, shared and tagged machines still need a code.')}</p>
        </>
      )}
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
    <Dialog title={t('Add a computer')} size="md" onClose={onClose} footer={connected
      ? <Button variant="primary" onClick={onClose}>{t('Done')}</Button>
      : <><Button variant="ghost" onClick={onClose}>{t('Close')}</Button><Button variant={expired ? 'primary' : 'secondary'} disabled={busy} loading={busy} onClick={mint}>{t('New code')}</Button></>}>
      <div className="stack gap">
        {err && <Banner kind="error" onRetry={mint} busy={busy}>{err}</Banner>}
        {!c && busy && <div className="pair-status"><Spinner /> {t('Getting a code…')}</div>}
        {c && !expired && (
          <>
            <CopyBox key={`l${c.code}`} label={t('Tabs app on the other computer')} text={c.link} hint={t('Click the link there, or paste it in Settings > Serving > Pair another computer.')} />
            <CopyBox key={`c${c.code}`} label={t('Or a terminal there, no app needed')} text={c.command} />
            {!joined && <span className="hint tnum">{t('Works once · expires in {v0}', { v0: mmss(left) })}</span>}
            {watch && <JoinStatus joined={joined} now={now} />}
          </>
        )}
        {expired && <Banner kind="warn">{t('This code expired before a computer used it. Get a new code.')}</Banner>}
        {!connected && (
          <>
            <p className="hint">{t('First time using the terminal command on that computer? It needs Node 22 and a copy of the Tabs code with')} <span className="mono">{t('pnpm install')}</span> {t('done. In that folder, run')} <span className="mono">{t('./bin/boathouse-daemon install-cli')}</span> {t('once.')}</p>
            <p className="hint">{t('The code gives that computer full control of this server, like you. Only use it on a computer you own.')}</p>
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
        <Button size="sm" icon="copy" onClick={copy}>{copied ? t('Copied') : t('Copy')}</Button>
      </div>
      {hint && <span className="hint">{hint}</span>}
    </div>
  )
}

function JoinStatus({ joined, now }: { joined: (LocalComputer & { at: number }) | null; now: number }) {
  if (!joined) return <div className="pair-status" role="status"><Spinner label={t('Waiting')} /> {t('Waiting for the other computer…')}</div>
  if (joined.online) return <div className="pair-status" role="status"><span className="dot ok" aria-hidden /> <span><strong>{joined.label}</strong> {t('is connected. It can now run tools for this server.')}</span></div>
  if (now - joined.at > STUCK_MS) return (
    <Banner kind="warn"><strong>{joined.label}</strong> {t('paired but has not connected. On that computer,')} <span className="mono">{t('boathouse-daemon status')}</span> {t('says why.')}</Banner>
  )
  return <div className="pair-status" role="status"><Spinner label={t('Connecting')} /> <span><strong>{joined.label}</strong> {t('paired. Waiting for it to connect…')}</span></div>
}
