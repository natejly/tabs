import { useRef, useState, type DragEvent, type FocusEvent, type InputHTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from 'react'
import { SEARCH_ENGINES, type SearchEngineId } from '@boathouse/protocol'
import { webTarget } from '../../../shared/webUrl'
import { addrParts } from '../lib/browserTab'
import { Icon } from './icons'
import { Button, Menu, type MenuEntry } from '../ui'
import { SiteInfoButton } from './SiteInfo'
import type { SiteTrouble } from '../../../shared/siteInfo'
import { t } from '../../../shared/i18n'
import './addressbar.css'

/** "Search Google or type a URL": names the engine the owner picked (Google when none, as webTarget does). */
export const addressPlaceholder = (engine?: SearchEngineId): string => engine === 'custom' ? 'Search or type a URL' : `Search ${(SEARCH_ENGINES.find((e) => e.id === engine) ?? SEARCH_ENGINES[1]).label} or type a URL`

/** The New tab's address bar, which finds Tabs things too: "Search Google or Tabs", naming the owner's engine. */
export const tabsPlaceholder = (engine?: SearchEngineId): string => engine === 'custom' ? t('Search the web or Tabs') : t('Search {engine} or Tabs', { engine: (SEARCH_ENGINES.find((e) => e.id === engine) ?? SEARCH_ENGINES[1]).label.replace(/ Search$/, '') })

/**
 * The one address and search field (a Chrome-style pill): the web tab's row, the Bot page's toolbar and the New tab page all draw it.
 * `page` is the address of the page on show: while the field is idle it reads as a lock and the host in bold with the rest dimmed; focusing it selects the whole address.
 * What Enter means (go to the address or search) is the caller's, through lib/webUrl webTarget.
 */
export function AddressBar({ value, onChange, onKeyDown, onFocus, onBlur, dropdown, page, siteInfo, trouble, prompt, chip, fullUrls, onPasteGo, onToggleFull, readOnly, placeholder, label = 'Address and search bar', inputRef, inputProps, className, trailing }: {
  value: string
  onChange?(v: string, e: InputEvent): void
  onKeyDown?(e: KeyboardEvent<HTMLInputElement>): void
  onFocus?(e: FocusEvent<HTMLInputElement>): void
  onBlur?(e: FocusEvent<HTMLInputElement>): void
  /** The suggestion list (components/AddressSuggest.tsx): drawn under the pill, over whatever is below it. */
  dropdown?: ReactNode
  page?: string
  /** The icon opens the site-information bubble (the owner's web tab). */
  siteInfo?: boolean
  /** The page did not load, or its certificate is not trusted: the icon and its bubble say so. */
  trouble?: SiteTrouble
  /** A pending site-permission request, drawn in a card under the lock (SiteInfoButton). */
  prompt?: ReactNode
  /** Keyword search mode (AddressSuggest): "Search Wikipedia" before the field; Backspace in the empty field or the chip's x leaves it. */
  chip?: { label: string; onExit(): void }
  /** Settings > Always show full URLs: the idle view keeps the scheme, host and path (off: the site name alone, until the field is clicked). */
  fullUrls?: boolean
  /** Right-click menu "Paste and go" / "Paste and search": what to do with the pasted text (newlines stripped). Without it the menu has no such row. */
  onPasteGo?(text: string): void
  /** Right-click menu "Always show full URLs" (a check). */
  onToggleFull?(): void
  readOnly?: boolean
  placeholder: string
  label?: string
  inputRef?: Ref<HTMLInputElement>
  inputProps?: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onKeyDown' | 'onFocus' | 'onBlur' | 'placeholder' | 'readOnly'>
  className?: string
  /** Page-action icons at the right end of the pill, inside it (the bookmark star). */
  trailing?: ReactNode
}) {
  const [focus, setFocus] = useState(false)
  const fresh = useRef(false) // this press is the one that focused the field: its mouseup must not drop the selection
  const parts = page ? addrParts(page) : null
  const idle = !!parts && !focus && value === page // the clean view only while the text is the page's own address
  const field = useRef<HTMLInputElement | null>(null)
  const setField = (el: HTMLInputElement | null) => { field.current = el; if (typeof inputRef === 'function') inputRef(el); else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el }
  const [menu, setMenu] = useState<string | null>(null) // the menu is open; the clipboard text it was opened with
  const openMenu = (e: MouseEvent) => {
    e.preventDefault()
    const el = field.current
    if (document.activeElement !== el) el?.focus()
    void (window.desktop?.omnibox?.clipboardText().catch(() => '') ?? Promise.resolve('')).then((t) => setMenu(t.replace(/[\r\n]+/g, ' ').trim()))
  }
  const items = (clip: string): MenuEntry[] => {
    const el = field.current, sel = !!el && el.selectionStart !== el.selectionEnd
    const insert = () => { el?.focus(); document.execCommand('insertText', false, clip) }
    return [
      { label: t('Cut'), disabled: !sel || readOnly, onSelect: () => { el?.focus(); document.execCommand('cut') } },
      { label: t('Copy'), disabled: !sel, onSelect: () => { el?.focus(); document.execCommand('copy') } },
      { label: t('Paste'), disabled: !clip || !!readOnly, onSelect: insert },
      ...(onPasteGo ? [{ label: webTarget(clip)?.search === false ? 'Paste and go' : 'Paste and search', disabled: !clip, onSelect: () => onPasteGo(clip) } as MenuEntry] : []),
      { label: t('Select all'), onSelect: () => { el?.focus(); el?.select() } },
      ...(onToggleFull ? ['sep' as const, { label: t('Always show full URLs'), checked: !!fullUrls, onSelect: onToggleFull } as MenuEntry] : []),
    ]
  }
  const dragUrl = (e: DragEvent<HTMLElement>) => { if (!page) return; e.dataTransfer.setData('text/uri-list', page); e.dataTransfer.setData('text/plain', page); e.dataTransfer.effectAllowed = 'copyLink' } // drag the site icon out as a link, as Chrome's lock icon does
  return (
    <div className={`ab${focus ? ' focus' : ''}${className ? ` ${className}` : ''}`} data-testid="omnibox" data-idle={idle || undefined} data-open={!!dropdown || undefined} data-dirty={(!focus && !!page && value !== '' && value !== page) || undefined}>
      {siteInfo && page && parts && !focus
        ? <span className="ab-drag" draggable onDragStart={dragUrl}><SiteInfoButton url={page} {...(trouble ? { trouble } : {})} {...(prompt ? { prompt } : {})} /></span>
        : <span className={`ab-ico${parts?.secure && !focus ? ' ok' : ''}`} draggable={!!page && !!parts && !focus} onDragStart={dragUrl}><Icon name={parts && !focus ? (parts.secure ? 'lock' : 'info') : 'search'} size={16} /></span>}
      {chip && <span className="ab-chip" data-testid="omnibox-chip">{chip.label}<Button variant="ghost" tabIndex={-1} aria-label={t('Leave search mode')} onMouseDown={(e) => e.preventDefault()} onClick={chip.onExit}><Icon name="x" size={12} /></Button></span>}
      <div className="ab-field">
        {idle && <span className="ab-shown truncate" aria-hidden="true">{fullUrls || !/^https?:/i.test(page ?? '') ? <><span>{parts.scheme}</span><strong>{parts.rawHost}</strong><span>{parts.rest}</span></> : <strong>{parts.host || page}</strong>}</span>}
        <input {...inputProps} ref={setField} onContextMenu={openMenu} className="ab-input" aria-label={label} value={value} placeholder={placeholder} readOnly={readOnly} spellCheck={false} autoComplete="off"
          onChange={(e) => onChange?.(e.target.value, e.nativeEvent as InputEvent)} onKeyDown={onKeyDown}
          onMouseDown={(e) => { fresh.current = document.activeElement !== e.currentTarget }}
          onMouseUp={(e) => { if (fresh.current) { fresh.current = false; e.preventDefault() } }}
          onFocus={(e) => { setFocus(true); const el = e.currentTarget; el.select(); onFocus?.(e) }} onBlur={(e) => { setFocus(false); onBlur?.(e) }} />
      </div>
      {trailing}
      {dropdown}
      {menu !== null && <Menu anchor={field as React.RefObject<HTMLElement>} label={t('Address bar')} items={items(menu)} onClose={() => setMenu(null)} />}
    </div>
  )
}
