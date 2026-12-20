import { useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../../../../shared/i18n'
import { MAX_RECIPIENTS, addRecipients, isValidEmail, removesLast, shouldCommit, suggest } from '../../lib/composer'

/** A row of recipient chips with a typing input; invalid addresses show as error chips. */
export function RecipientField({ label, chips, onChange, pool, trailing, autoFocus, readOnly }: {
  label: string; chips: string[]; onChange(next: string[]): void; pool: string[]; trailing?: ReactNode; autoFocus?: boolean; readOnly?: boolean
}) {
  const id = useId()
  const [text, setText] = useState('')
  const [active, setActive] = useState(-1)
  const [open, setOpen] = useState(true)
  const [note, setNote] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const options = useMemo(() => (open ? suggest(pool, text, chips) : []), [pool, text, chips, open])

  const commit = (raw: string) => {
    const r = addRecipients(chips, raw)
    if (r.chips.length !== chips.length) onChange(r.chips)
    setNote(r.overflow ? `At most ${MAX_RECIPIENTS} addresses` : null)
    setText(''); setActive(-1)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) return // Send shortcut, handled by the composer
    if (e.key === 'ArrowDown' && options.length) { e.preventDefault(); setActive((a) => (a + 1) % options.length); return }
    if (e.key === 'ArrowUp' && options.length) { e.preventDefault(); setActive((a) => (a <= 0 ? options.length - 1 : a - 1)); return }
    if (e.key === 'Escape' && options.length) { e.preventDefault(); e.stopPropagation(); setOpen(false); return }
    if (e.key === 'Enter' && active >= 0 && options[active]) { e.preventDefault(); commit(options[active]!); return }
    if (shouldCommit(e.key, text)) { e.preventDefault(); commit(text); return }
    if (removesLast(e.key, text, chips.length)) { e.preventDefault(); onChange(chips.slice(0, -1)) }
  }
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const t = e.clipboardData.getData('text')
    if (!/[\s,;<]/.test(t.trim())) return // a single plain address types in normally
    e.preventDefault(); commit(`${text} ${t}`)
  }
  const listId = `${id}-list`
  return (
    <div className="cmp-row">
      <label className="cmp-label" htmlFor={id}>{label}</label>
      <div className="cmp-chips" onClick={() => input.current?.focus()}>
        {chips.map((c) => (
          <span key={c.toLowerCase()} className={`cmp-chip${isValidEmail(c) ? '' : ' bad'}`} title={isValidEmail(c) ? c : `${c} is not a valid address`}>
            <span className="cmp-chip-text">{c}</span>
            {!readOnly && <button type="button" className="cmp-chip-x" aria-label={t('Remove {c}', { c })} onClick={(e) => { e.stopPropagation(); onChange(chips.filter((x) => x !== c)); input.current?.focus() }}>×</button>}
          </span>
        ))}
        {!readOnly && (
          <input
            ref={input} id={id} className="cmp-input cmp-recip" value={text} autoFocus={autoFocus} autoComplete="off" spellCheck={false}
            role="combobox" aria-expanded={options.length > 0} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-o${active}` : undefined}
            aria-label={`${label} recipients`}
            onChange={(e) => { setText(e.target.value); setActive(-1); setOpen(true) }}
            onKeyDown={onKeyDown} onPaste={onPaste} onBlur={() => { if (text.trim()) commit(text) }}
          />
        )}
        {options.length > 0 && (
          <ul id={listId} role="listbox" className="cmp-suggest" aria-label={`${label} suggestions`}>
            {options.map((o, i) => (
              <li key={o} id={`${id}-o${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); commit(o) }}>{o}</li>
            ))}
          </ul>
        )}
      </div>
      {trailing}
      {note && <span className="cmp-note" role="status">{note}</span>}
    </div>
  )
}
