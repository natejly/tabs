import { useState, type FormEvent, type ReactNode } from 'react'
import { t } from '../../../shared/i18n'
import { tabSite } from '../../../shared/siteName'
import type { BoxRow } from '../lib/openBox'
import { NTP_PARTS, shortcutOf, togglePart, type NtpPart, type NtpPrefs, type Shortcut } from '../lib/ntpShortcuts'
import { Button, Dialog, MenuTrigger, Tip, type MenuEntry } from '../ui'
import { Favicon } from './Favicon'
import { Icon } from './icons'

/** A tile's name: the owner's own words, or the site's short name ("GitHub", not its page title). The full title is the tooltip. */
const tileName = (r: BoxRow): string => r.tile ?? (r.mine ? r.label : (r.url && tabSite(r.url)) || r.label)

/** One round icon with a name under it, as Chrome draws a shortcut. A site tile also has a ⋮ menu (Edit, Remove). */
export function Tile({ row, icon, sel, props, onEdit, onRemove }: { row: BoxRow; icon: ReactNode; sel: boolean; props: Record<string, unknown>; onEdit?(): void; onRemove?(): void }) {
  const name = tileName(row)
  return (
    <div className={`ntp-tilewrap${sel ? ' sel' : ''}`}>
      <Tip label={row.group === 'Computer' ? row.sub : row.label}><button type="button" className="ntp-tile" aria-label={row.live ? `${row.label}, ${t('Live')}` : row.label} {...props}>
        <span className="ntp-tile-ico">{row.url ? <Favicon url={row.url} size={24} probe /> : icon}{row.live && <i className="ntp-tile-live" aria-hidden="true" />}</span>
        <span className="ntp-tile-t truncate">{name}</span>
      </button></Tip>
      {onEdit && onRemove && (
        <MenuTrigger label={t('Shortcut')} side="bottom" align="end" items={[
          { label: t('Edit shortcut'), icon: 'edit', onSelect: onEdit },
          { label: t('Remove'), icon: 'x', onSelect: onRemove },
        ]}>{(p) => <Button {...p} variant="ghost" icon="moreV" className="ntp-tile-more" aria-label={t('More actions for {name}', { name })} />}</MenuTrigger>
      )}
    </div>
  )
}

export function AddTile({ onAdd }: { onAdd(): void }) {
  return (
    <div className="ntp-tilewrap">
      <button type="button" className="ntp-tile" data-testid="ntp-add-shortcut" onClick={onAdd}>
        <span className="ntp-tile-ico"><Icon name="plus" size={20} /></span>
        <span className="ntp-tile-t truncate">{t('Add shortcut')}</span>
      </button>
    </div>
  )
}

/** Chrome's Add / Edit shortcut dialog: a name and an address; Done stays off until the address is one. */
export function ShortcutDialog({ was, taken, onSave, onClose }: { was?: { title: string; url: string }; /** Another shortcut already goes to this address. */ taken(url: string): boolean; onSave(s: Shortcut): void; onClose(): void }) {
  const [title, setTitle] = useState(was?.title ?? '')
  const [url, setUrl] = useState(was?.url ?? '')
  const made = shortcutOf(title, url), dup = !!made && taken(made.url)
  const next = dup ? null : made
  const save = (e?: FormEvent) => { e?.preventDefault(); if (next) { onSave(next); onClose() } }
  return (
    <Dialog title={was ? t('Edit shortcut') : t('Add shortcut')} size="sm" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!next} onClick={() => save()}>{t('Done')}</Button></>}>
      <form className="ntp-form" onSubmit={save}>
        <label className="bm-bubble-f"><span>{t('Name')}</span><input className="ui-field ui-input" autoFocus value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} aria-label={t('Name')} /></label>
        <label className="bm-bubble-f"><span>{t('URL')}</span><input className="ui-field ui-input" value={url} onChange={(e) => setUrl(e.target.value)} aria-label={t('URL')} spellCheck={false} placeholder="example.com" /></label>{/* i18n-ignore: an address, not copy */}
        {dup && <p className="ntp-form-bad" role="alert">{t('You already have a shortcut to this page.')}</p>}
        {!!url.trim() && !made && <p className="ntp-form-bad" role="alert">{t('Enter a web address, like example.com.')}</p>}
        <button type="submit" hidden />{/* Enter in either field saves */}
      </form>
    </Dialog>
  )
}

const partName = (p: NtpPart): string => ({ sites: t('Most visited sites'), coding: t('Coding sessions'), running: t('Running now'), library: t('Library'), servers: t('Local servers') })[p]

/** The corner button (Chrome's "Customize Chrome"): what the page shows, and the way to the app's themes. */
export function CustomizeButton({ prefs, change, onThemes }: { prefs: NtpPrefs; change(f: (p: NtpPrefs) => NtpPrefs): void; onThemes(): void }) {
  const items: MenuEntry[] = [
    ...NTP_PARTS.map((p): MenuEntry => ({ label: partName(p), checked: !prefs.off.includes(p), keepOpen: true, onSelect: () => change((x) => togglePart(x, p)) })),
    ...(prefs.hidden.length ? ['sep' as const, { label: t('Restore removed sites'), icon: 'undo', onSelect: () => change((x) => ({ ...x, hidden: [] })) } as MenuEntry] : []),
    'sep', { label: t('Themes and colors'), icon: 'canvas', onSelect: onThemes },
  ]
  return <MenuTrigger label={t('Customize this page')} side="top" align="end" items={items}>{(p) => <Button {...p} variant="secondary" icon="edit" className="ntp-cust" data-testid="ntp-customize">{t('Customize')}</Button>}</MenuTrigger>
}
