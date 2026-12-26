import type { CSSProperties } from 'react'
import type { DownloadRow } from '@boathouse/protocol'
import { useApp } from '../context'
import { detailOf, fileIconOf } from '../lib/downloads'
import { openItem } from '../lib/stage'
import { Button, MenuTrigger, type MenuEntry } from '../ui'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'

/**
 * One download, as Chrome draws it in the bubble and on its Downloads page: file icon, name, status line, a thin bar while it runs, then the buttons for the state
 * (Pause or Resume and Cancel; Open and Show in Finder) and a menu (Open, Always open files of this type, Show in Finder, Cancel, Remove from list). Everything goes through main by id.
 */
export function DownloadRowView({ r, now, botId, onShown }: { r: DownloadRow; now: number; botId: string; /** the row opened something: the bubble closes */ onShown?(): void }) {
  const { toast } = useApp()
  const d = window.desktop.downloads
  if (!d) return null
  const act = (f: () => Promise<boolean | void>, fail: string) => { void f().then((ok) => { if (ok === false) toast(fail) }).catch(() => toast(fail)) }
  const view = () => void d.view(r.id).then((v) => {
    if (!v) { toast(t('This file cannot be shown in the browser')); return }
    openItem({ kind: 'dlview', ref: r.id, botId, title: v.name })
    onShown?.()
  }).catch(() => toast(t('This file cannot be shown in the browser')))
  const done = r.state === 'done'
  const items: MenuEntry[] = [
    ...(done ? [
      { label: t('Open with default app'), icon: 'file' as const, disabled: !r.openable, onSelect: () => act(() => d.open(r.id), 'Could not open the file') },
      { label: t('Always open files of this type'), icon: 'check' as const, checked: r.alwaysOpen, disabled: !r.openable, onSelect: () => act(() => d.alwaysOpen(r.id, !r.alwaysOpen), 'This type cannot open by itself') },
      { label: t('Show in Finder'), icon: 'folder' as const, onSelect: () => act(() => d.reveal(r.id), 'The file is not in its folder any more') },
      'sep' as const,
    ] : []),
    ...(r.state === 'progress' ? [{ label: t('Cancel'), icon: 'x' as const, onSelect: () => act(() => d.cancel(r.id), 'Could not cancel') }] : []),
    { label: t('Remove from list'), icon: 'trash' as const, onSelect: () => act(() => d.remove(r.id), 'Could not remove it') },
  ]
  return (
    <li className={`dl-row is-${r.state}${r.paused ? ' paused' : ''}`}>
      <span className="dl-ico"><Icon name={fileIconOf(r.name)} size={20} /></span>
      <span className="dl-main">
        <span className="dl-name truncate" title={r.name}>{r.name}</span>
        <span className="dl-sub hint truncate">{r.paused ? `Paused · ${detailOf(r, now)}` : detailOf(r, now)}</span>
        {r.state === 'progress' && <span className="dl-bar" role="progressbar" aria-label={`Downloading ${r.name}`} aria-valuemin={0} aria-valuemax={100} {...(r.total ? { 'aria-valuenow': Math.round((r.received / r.total) * 100) } : {})}><span style={r.total ? { '--p': Math.min(1, r.received / r.total) } as CSSProperties : undefined} className={r.total ? '' : 'spin'} /></span>}
      </span>
      <span className="dl-act">
        {r.state === 'progress' && <Button size="sm" variant="ghost" icon={r.paused ? 'play' : 'pause'} aria-label={`${r.paused ? 'Resume' : 'Pause'} ${r.name}`} tip={r.paused ? 'Resume' : 'Pause'} onClick={() => act(() => (r.paused ? d.resume(r.id) : d.pause(r.id)), r.paused ? 'Could not resume' : 'Could not pause')} />}
        {r.state === 'progress' && <Button size="sm" variant="ghost" icon="x" aria-label={`Cancel ${r.name}`} tip="Cancel" onClick={() => act(() => d.cancel(r.id), 'Could not cancel')} />}
        {r.retryable && <Button size="sm" variant="ghost" icon="routines" aria-label={`Try ${r.name} again`} tip="Try again" onClick={() => act(() => d.retry(r.id), 'This download cannot be retried')} />}
        {done && <Button size="sm" variant="ghost" className="dl-late" icon="folder" aria-label={t('Show {name} in Finder', { name: r.name })} tip={t('Show in Finder')} onClick={() => act(() => d.reveal(r.id), 'The file is not in its folder any more')} />}
        {done && <Button size="sm" variant="ghost" className="dl-late" icon="globe" aria-label={`Open ${r.name} in browser`} tip={r.viewable ? 'Open in browser' : 'This type cannot be shown in the browser'} disabled={!r.viewable} onClick={view} />}
        <MenuTrigger label={`Actions for ${r.name}`} items={items} side="bottom" align="end">{(p) => <Button {...p} size="sm" variant="ghost" className="dl-late" icon="moreH" aria-label={`More for ${r.name}`} tip="More" />}</MenuTrigger>
      </span>
    </li>
  )
}
