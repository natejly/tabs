import { useEffect, useRef } from 'react'
import { editGroup, GROUP_COLORS, ungroup, type TabGroup } from '../lib/tabGroups'
import { LayerPortal } from './BotWebHost'
import { useDismiss } from '../ui/hooks'
import { t } from '../../../shared/i18n'
import { useDismiss } from '../ui/hooks'

/** Chrome's group editor bubble: a name field, the nine colours, then new tab in group, ungroup and close group. It sits in the webview layer, above the page (like the tab menu). */
export function GroupBubble({ group, anchor, onClose, onNewTab, onMoveWindow, onCloseGroup }: { group: TabGroup; anchor: HTMLElement; onClose(): void; onNewTab(): void; /** Absent without the desktop bridge. */ onMoveWindow?(): void; onCloseGroup(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  useDismiss({ active: true, onDismiss: onClose, inside: [ref] }) // outside press and Escape, innermost layer only
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input')?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', key, true); window.addEventListener('blur', onClose)
    return () => { document.removeEventListener('keydown', key, true); window.removeEventListener('blur', onClose) }
  }, [onClose])
  useDismiss({ active: true, onDismiss: onClose, inside: [ref] }) // Escape and an outside press
  const row = (label: string, run: () => void) => <button type="button" role="menuitem" className="bs-menu-item" onClick={() => { onClose(); run() }}>{label}</button>
  return (
    <LayerPortal anchor={anchor} align="left">
      <div ref={ref} className="bs-menu bs-gbubble" role="dialog" aria-label={t('Edit tab group')} data-testid="group-bubble">
        <input className="bs-gname" type="text" value={group.name} placeholder={t('Name this group')} aria-label={t('Group name')} maxLength={60} onChange={(e) => editGroup(group.id, { name: e.target.value })} />
        <div className="bs-gcolors" role="radiogroup" aria-label={t('Group colour')}>
          {GROUP_COLORS.map((c) => <button key={c} type="button" role="radio" className="bs-gsw" data-c={c} aria-checked={group.color === c} aria-label={c} title={c} onClick={() => editGroup(group.id, { color: c })} />)}
        </div>
        <div className="bs-menu-sep" role="separator" />
        {row('New tab in group', onNewTab)}
        {row('Ungroup', () => ungroup(group.id))}
        {onMoveWindow && row('Move group to new window', onMoveWindow)}
        {row('Close group', onCloseGroup)}
      </div>
    </LayerPortal>
  )
}
