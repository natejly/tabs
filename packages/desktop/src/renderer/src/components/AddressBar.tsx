import { useRef, useState, type FocusEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { SEARCH_ENGINES, type SearchEngineId } from '@boathouse/protocol'
import { addrParts } from '../lib/browserTab'
import { Icon } from './icons'
import { SiteInfoButton } from './SiteInfo'
import './addressbar.css'

/** "Search Google or type a URL": names the engine the owner picked (Google when none, as webTarget does). */
export const addressPlaceholder = (engine?: SearchEngineId): string => `Search ${(SEARCH_ENGINES.find((e) => e.id === engine) ?? SEARCH_ENGINES[1]).label} or type a URL`

/**
 * The one address and search field (a Chrome-style pill): the web tab's row, the Bot page's toolbar and the New tab page all draw it.
 * `page` is the address of the page on show: while the field is idle it reads as a lock and the host in bold with the rest dimmed; focusing it selects the whole address.
 * What Enter means (go to the address or search) is the caller's, through lib/webUrl webTarget.
 */
export function AddressBar({ value, onChange, onKeyDown, onFocus, onBlur, dropdown, page, siteInfo, readOnly, placeholder, label = 'Address and search bar', inputRef, inputProps, className }: {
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
  readOnly?: boolean
  placeholder: string
  label?: string
  inputRef?: Ref<HTMLInputElement>
  inputProps?: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onKeyDown' | 'onFocus' | 'onBlur' | 'placeholder' | 'readOnly'>
  className?: string
}) {
  const [focus, setFocus] = useState(false)
  const fresh = useRef(false) // this press is the one that focused the field: its mouseup must not drop the selection
  const parts = page ? addrParts(page) : null
  const idle = !!parts && !focus && value === page // the clean view only while the text is the page's own address
  return (
    <div className={`ab${focus ? ' focus' : ''}${className ? ` ${className}` : ''}`} data-testid="omnibox" data-idle={idle || undefined}>
      {siteInfo && page && parts && !focus
        ? <SiteInfoButton url={page} />
        : <span className={`ab-ico${parts?.secure && !focus ? ' ok' : ''}`}><Icon name={parts && !focus ? (parts.secure ? 'lock' : 'info') : 'search'} size={16} /></span>}
      <div className="ab-field">
        {idle && <span className="ab-shown truncate" aria-hidden="true"><strong>{parts.host}</strong><span>{parts.rest}</span></span>}
        <input {...inputProps} ref={inputRef} className="ab-input" aria-label={label} value={value} placeholder={placeholder} readOnly={readOnly} spellCheck={false} autoComplete="off"
          onChange={(e) => onChange?.(e.target.value, e.nativeEvent as InputEvent)} onKeyDown={onKeyDown}
          onMouseDown={(e) => { fresh.current = document.activeElement !== e.currentTarget }}
          onMouseUp={(e) => { if (fresh.current) { fresh.current = false; e.preventDefault() } }}
          onFocus={(e) => { setFocus(true); const el = e.currentTarget; el.select(); onFocus?.(e) }} onBlur={(e) => { setFocus(false); onBlur?.(e) }} />
      </div>
      {dropdown}
    </div>
  )
}
