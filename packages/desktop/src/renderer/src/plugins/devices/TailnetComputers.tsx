import type { TailnetComputer } from '@tabs/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Spinner } from '../../ui'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

/**
 * The owner's other computers on Tailscale, one settings row each (a fragment: the rows sit straight in the section's card). One that is open to others too pairs by itself (main/autopair.ts), or
 * right here; for the others `onCode` gets the address, and the code comes from that computer. One paired in one direction only offers the other (`onBack`). Asked again when `again` changes, when the window comes back to the front,
 * since the switch is flipped on the other computer, and while one is about to pair by itself (`onPaired` when it did). One taken off the list that can still use this computer says so, with a way to end that.
 */
export function TailnetComputers({ busy, again = 0, onCode, onPair, onBack, onPaired }: { busy: boolean; again?: number; onCode(url: string): void; onPair(url: string, name: string): void; onBack?(backendId: string, name: string): void; onPaired?(): void }) {
  const [list, setList] = useState<TailnetComputer[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const turn = useRef(0)
  const load = useCallback(() => {
    const mine = ++turn.current
    window.desktop.tailnetComputers!().then((l) => { if (mine === turn.current) { setList(l); setErr(null) } }).catch((e) => { if (mine === turn.current) { setErr(errText(e)); setList([]) } })
  }, [])
  useEffect(() => { load(); return () => { turn.current++ } }, [load, again])
  useEffect(() => { window.addEventListener('focus', load); return () => window.removeEventListener('focus', load) }, [load])
  const active = useViewActive(), soon = !!list?.some((c) => c.alone === 'soon'), paired = list?.filter((c) => c.paired).length
  useEffect(() => { if (!soon || !active) return; const i = setInterval(load, 5000); return () => clearInterval(i) }, [soon, active, load])
  const before = useRef<number | undefined>(undefined)
  useEffect(() => { if (before.current !== undefined && paired !== before.current) onPaired?.(); before.current = paired }, [paired]) // eslint-disable-line react-hooks/exhaustive-deps -- only when the number changes
  const end = (c: TailnetComputer) => { window.desktop.endAccess!(c.inside!).then((r) => { if (r.ok) load(); else setErr(errText(r.error ?? 'Could not end its access')) }).catch((e) => setErr(errText(e))) }
  const why = (c: TailnetComputer) => (c.inside && c.backendId ? t('That computer removed this one, but it can still use this computer: run Bots and commands here.')
    : c.inside ? t('Not in your list, but it can still use this computer: run Bots and commands here.')
    : !c.online ? t('Offline')
    : c.both ? t('Paired. Each can run Bots and coding sessions on the other.')
    : c.paired && c.alone === 'soon' ? t('Paired. The other direction follows by itself.')
    : c.paired ? (onBack ? t('Paired one way: this computer can use it. Let it open this computer\'s server too?') : t('Already paired'))
    : !c.url ? t('Tabs is not open to other computers there. On that computer, turn on "Let other computers use this server" in Settings > Serving.')
    : c.removed && c.backendId ? t('That computer removed this one. To pair again, use a code from it.')
    : c.removed ? t('Removed, so it does not pair by itself. To pair again, use a code from that computer.')
    : c.twin === '' ? t('It has the same id as this computer, so the two cannot pair. Its Tabs data may be a copy of this one.')
    : c.alone === 'closed' ? t('Ready. To pair without a code, turn on "Let other computers use this server" on this computer too.')
    : c.twin ? t('It has the same id as {name}: its Tabs data may be a copy. Press Pair to add it as a server of its own.', { name: c.twin })
    : c.alone === 'soon' ? t('Pairs by itself in a moment.')
    : c.auto ? (c.said ? errText(c.said) : t('Ready. Pairs without a code.'))
    : t('Ready. Needs a code from that computer.'))
  if (err) return <Banner kind="error" onRetry={load}>{err}</Banner>
  if (!list) return <div className="row gap-2" role="status"><Spinner label={t('Checking…')} /> <span className="hint">{t('Looking for your computers on Tailscale…')}</span></div>
  if (!list.length) return <p className="hint">{t('No other computers found. Check that Tailscale is connected on both, or use an address and a code.')}</p>
  return list.map((c) => (
    <SettingRow key={`${c.name}:${c.os}`} label={c.name} desc={why(c)}>
      {c.inside && window.desktop.endAccess && <Button size="sm" variant="ghost" disabled={busy} aria-label={t('End access for {name}', { name: c.name })} onClick={() => end(c)}>{t('End its access')}</Button>}
      {c.url && !c.paired && c.twin !== ''
        ? c.auto && !c.removed && c.alone !== 'closed'
          ? <Button size="sm" disabled={busy} aria-label={t('Pair with {name}', { name: c.name })} onClick={() => onPair(c.url!, c.name)}>{t('Pair')}</Button>
          : <Button size="sm" disabled={busy} aria-label={t('Enter a code for {name}', { name: c.name })} onClick={() => onCode(c.url!)}>{t('Enter a code')}</Button>
        : c.both ? <span className="badge ok">{t('Paired')}</span>
        : c.paired && c.online && c.alone !== 'soon' && c.backendId && onBack && <Button size="sm" disabled={busy} loading={busy} aria-label={t('Pair both ways with {name}', { name: c.name })} onClick={() => onBack(c.backendId!, c.name)}>{t('Pair both ways')}</Button>}
    </SettingRow>
  ))
}
