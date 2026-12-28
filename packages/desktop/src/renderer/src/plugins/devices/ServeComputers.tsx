import type { ComputerCode, LocalComputer, LocalServing } from '@tabs/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Dialog, Spinner, Switch, useNow } from '../../ui'
import { t } from '../../../../shared/i18n'
import { rich } from '../../lib/i18nRich'
import { newlyJoined } from './joined'

const WHY: Record<Exclude<LocalServing['state'], 'on'>, string> = {
  'no-tailscale': 'Tailscale is not installed on this computer.',
  'no-address': 'Tailscale has no address yet. Sign in to Tailscale first.',
  'server-down': 'This computer’s own server is not running.',
  off: 'Off. Only this computer can use its server.',
  restart: 'Saved. Restart Tabs to start listening.',
  taken: 'Another program is using the address your other computers would use. Close it, then try again.',
}

/** "Let other computers use this server": the local server's Tailscale listener, pairing by itself (its switch shows before the server is open, so it can be off from the start), and a code for another computer. Always the local server, whichever one is active.
 * A fragment of settings rows. `onChanged`: the server or the switch did, so what the other rows say may be old. */
export function ServeComputers({ again = 0, onChanged }: { again?: number; onChanged?(): void }) {
  const [s, setS] = useState<LocalServing | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => { window.desktop.localServing!().then(setS).catch((e) => setErr(errText(e))) }, [])
  useEffect(load, [load, again])
  useEffect(() => { window.addEventListener('boathouse:bind', load); return () => window.removeEventListener('boathouse:bind', load) }, [load])
  const change = (f: () => Promise<LocalServing>) => { setBusy(true); setErr(null); f().then((x) => { setS(x); onChanged?.() }).catch((e) => setErr(errText(e))).finally(() => setBusy(false)) }
  const on = s?.state === 'on', auto = useRef<HTMLInputElement>(null), pressed = useRef(false)
  const turnOn = () => { pressed.current = true; change(() => window.desktop.localServe!()) }
  useEffect(() => { // the button that had the keyboard focus is gone: on to the next control
    if (!pressed.current || busy) return
    pressed.current = false
    if (on && document.activeElement === document.body) auto.current?.focus()
  }, [on, busy])
  return (
    <>
      <SettingRow setting="devices.serve" label={t('Let other computers use this server')} desc={!s ? t('Checking…') : s.state === 'on'
        ? `${t('On at {address}.', { address: s.address ?? '' })}${s.reachable ? '' : ` ${t('(not reachable from here)')}`} ${t('Computers you add can run Bots, tools and coding sessions for this server.')}`
        : `${t(WHY[s.state])}${s.state === 'off' && s.autoPair ? ` ${t('Turned on, your other computers pair with this one by themselves, as described below.')}` : ''}`}>
        {!s ? <Spinner /> : on
          ? <span className="badge ok">{t('On')}</span>
          : <Button size="sm" variant="primary" disabled={busy || s.state === 'no-tailscale' || s.state === 'no-address' || s.state === 'server-down'} loading={busy} onClick={turnOn}>{s.state === 'taken' ? t('Try again') : t('Turn on')}</Button>}
      </SettingRow>
      {s?.autoPair !== undefined && window.desktop.localAutoPair && (
        <SettingRow setting="devices.auto-pair" label={t('Pair my computers automatically')} desc={s.autoPair
          ? t('Your computers on the same Tailscale account pair by themselves when "Let other computers use this server" is on for both. Each can then run Bots, commands and coding sessions on the other. No question is asked, so this trusts every one of those computers: where Tabs is closed or not installed, any program could pass for Tabs and get full control of this computer. A notification names each computer that comes in. Turn it off if you do not trust them all. Phones, shared and tagged machines still need a code. A computer you remove stays removed.')
          : t('Off. Your other computers need a code. Those already paired stay paired.')}>
          <Switch ref={auto} label={t('Pair my computers automatically')} checked={s.autoPair} disabled={busy} onChange={(v) => change(() => window.desktop.localAutoPair!(v))} />
        </SettingRow>
      )}
      {on && (
        <SettingRow label={t('Add a computer with a code')} desc={t('A one-time link or command to use on the other computer.')}>
          <Button size="sm" icon="plus" onClick={() => setAdding(true)}>{t('Add a computer')}</Button>
        </SettingRow>
      )}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {adding && <AddComputerDialog onClose={() => setAdding(false)} />}
    </>
  )
}

const STUCK_MS = 45_000 // paired but no connection this long: point at `tabs-daemon status` on that computer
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
  const before = useRef<LocalComputer[] | null>(null) // computers already paired when this code was minted
  const watch = !!window.desktop.localComputers

  const mint = useCallback(() => {
    setBusy(true); setErr(null); setJoined(null); before.current = null
    const known = watch ? window.desktop.localComputers!().catch(() => null) : Promise.resolve(null)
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
      const fresh = newlyJoined(before.current, l)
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
            <CopyBox key={`l${c.code}`} label={t('Tabs app on the other computer')} text={c.link} hint={t('Open the link there, or paste it in Settings > Serving > Pair another computer.')} />
            <CopyBox key={`c${c.code}`} label={t('Or a terminal there, no app needed')} text={c.command} />
            {!joined && <span className="hint tnum">{t('Works once · expires in {v0}', { v0: mmss(left) })}</span>}
            {watch && <JoinStatus joined={joined} now={now} />}
          </>
        )}
        {expired && <Banner kind="warn">{t('This code expired before a new computer used it. A computer that was paired already is still in the list and needs no code. For any other, get a new code.')}</Banner>}
        {!connected && (
          <>
            <p className="hint">{t('First time using the terminal command on that computer? It needs Node 22 and a copy of the Tabs code with')} <span className="mono">{t('pnpm install')}</span> {t('done. In that folder, run')} <span className="mono">{t('./bin/tabs-daemon install-cli')}</span> {t('once.')}</p>
            {/* A copy from before the rename has only the old command; the current one keeps it too, so this works either way. */}
            <p className="hint">{rich('If that computer does not find <c>tabs-daemon</c>, it was set up under the old name: use <c>boathouse-daemon</c> instead.', { c: (x) => <span className="mono">{x}</span> })}</p>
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
    <Banner kind="warn"><strong>{joined.label}</strong> {rich('is paired and can use this server, but it is not running tools for it. If you want that, make a new code and join again there with "Let these servers run commands" ticked. If it was ticked, <c>tabs-daemon status</c> there says why.', { c: (x) => <span className="mono">{x}</span> })}</Banner>
  )
  return <div className="pair-status" role="status"><Spinner label={t('Connecting')} /> <span><strong>{joined.label}</strong> {t('paired. Waiting for it to connect…')}</span></div>
}
