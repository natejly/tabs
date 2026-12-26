import type { TailnetComputer } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { Button, Spinner } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The owner's other computers on Tailscale. Choosing one fills in its address and the code comes from that computer; one that opted in to pairing without a code pairs right here. */
export function TailnetPicker({ url, busy, onPick, onPair }: { url: string; busy: boolean; onPick(url: string): void; onPair(url: string): void }) {
  const [list, setList] = useState<TailnetComputer[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    setList(null); setErr(null)
    window.desktop.tailnetComputers!().then(setList).catch((e) => { setErr(errText(e)); setList([]) })
  }, [])
  useEffect(load, [load])
  const why = (c: TailnetComputer) => (!c.online ? t('Offline') : !c.url ? t('Tabs is not open to other computers there') : c.paired ? t('Already paired') : c.auto ? t('Pairs without a code') : t('Tabs is ready to pair'))
  return (
    <div className="stack gap-2" role="group" aria-label={t('Your computers on Tailscale')}>
      <div className="row gap-3">
        <strong>{t('Your computers on Tailscale')}</strong>
        {list ? <Button size="sm" variant="ghost" onClick={load}>{t('Re-check')}</Button> : <Spinner label={t('Checking…')} />}
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {list && !err && list.length === 0 && <p className="hint">{t('None found. Check that Tailscale is connected on both computers, or type an address below.')}</p>}
      {list?.map((c) => (
        <div key={`${c.name}:${c.os}`} className="row gap-3" role="group" aria-label={c.name}>
          <span className={`dot ${c.url ? 'ok' : ''}`} aria-hidden />
          <span>{c.name} <span className="hint">{why(c)}</span></span>
          {c.url && c.auto && !c.paired && <Button size="sm" variant="primary" disabled={busy} onClick={() => onPair(c.url!)}>{t('Pair')}</Button>}
          {c.url && !(c.auto && !c.paired) && <Button size="sm" aria-pressed={url === c.url} disabled={url === c.url} onClick={() => onPick(c.url!)}>{url === c.url ? t('Chosen') : t('Choose')}</Button>}
        </div>
      ))}
      {list?.some((c) => c.online && !c.url) && <p className="hint">{t('To open Tabs on a computer: Settings > Serving > Let other computers use this server, there.')}</p>}
    </div>
  )
}
