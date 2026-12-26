import type { TailnetComputer } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Spinner } from '../../ui'
import { t } from '../../../../shared/i18n'

/**
 * The owner's other computers on Tailscale, one settings row each (a fragment: the rows sit straight in the section's card). One that opted in to pairing without a code pairs
 * right here; for the others `onCode` gets the address, and the code comes from that computer. One paired in one direction only offers the other (`onBack`). Asked again when `again` changes and when the window comes back to the front,
 * since the switch is flipped on the other computer.
 */
export function TailnetComputers({ busy, again = 0, onCode, onPair, onBack }: { busy: boolean; again?: number; onCode(url: string): void; onPair(url: string, name: string): void; onBack?(backendId: string, name: string): void }) {
  const [list, setList] = useState<TailnetComputer[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const turn = useRef(0)
  const load = useCallback(() => {
    const mine = ++turn.current
    window.desktop.tailnetComputers!().then((l) => { if (mine === turn.current) { setList(l); setErr(null) } }).catch((e) => { if (mine === turn.current) { setErr(errText(e)); setList([]) } })
  }, [])
  useEffect(() => { load(); return () => { turn.current++ } }, [load, again])
  useEffect(() => { window.addEventListener('focus', load); return () => window.removeEventListener('focus', load) }, [load])
  const why = (c: TailnetComputer) => (!c.online ? t('Offline')
    : c.both ? t('Paired. Each can run Bots and coding sessions on the other.')
    : c.paired ? (onBack ? t('Paired one way: it can use this computer. Let this computer use it too?') : t('Already paired'))
    : !c.url ? t('Tabs is not open to other computers there. On that computer, turn on Settings > Serving > Let other computers use this server.')
    : c.auto ? t('Ready. Pairs without a code.')
    : t('Ready. Needs a code from that computer.'))
  if (err) return <Banner kind="error" onRetry={load}>{err}</Banner>
  if (!list) return <div className="row gap-2" role="status"><Spinner label={t('Checking…')} /> <span className="hint">{t('Looking for your computers on Tailscale…')}</span></div>
  if (!list.length) return <p className="hint">{t('No other computers found. Check that Tailscale is connected on both, or use an address and a code.')}</p>
  return list.map((c) => (
    <SettingRow key={`${c.name}:${c.os}`} label={c.name} desc={why(c)}>
      {c.url && !c.paired
        ? c.auto
          ? <Button size="sm" variant="primary" disabled={busy} aria-label={t('Pair with {name}', { name: c.name })} onClick={() => onPair(c.url!, c.name)}>{t('Pair')}</Button>
          : <Button size="sm" disabled={busy} aria-label={t('Enter a code for {name}', { name: c.name })} onClick={() => onCode(c.url!)}>{t('Enter a code')}</Button>
        : c.both ? <span className="badge ok">{t('Paired')}</span>
        : c.paired && c.online && c.backendId && onBack && <Button size="sm" variant="primary" disabled={busy} loading={busy} aria-label={t('Pair both ways with {name}', { name: c.name })} onClick={() => onBack(c.backendId!, c.name)}>{t('Pair both ways')}</Button>}
    </SettingRow>
  ))
}
