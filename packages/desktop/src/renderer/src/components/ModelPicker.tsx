import { useState } from 'react'
import { claudeLabel, customModelId, isVersionedClaudeId } from '@boathouse/protocol'
import { emit } from '../lib/bus'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/** One model from the usable list. A stored id outside the list stays selected as "(not connected)" so a saved setting never changes silently; a typed Claude id reads "(custom)". */
export interface ModelPickerOption {
  id: string
  label: string
  /** Short text after the name: who pays for this row. */
  tag?: string
}

type Groups = readonly { label: string; options: readonly ModelPickerOption[] }[]
/** The select's last row: opens the custom id field instead of picking. Never stored. */
export const CUSTOM_ROW = '\0custom'

/** A stored claude-cli id the list does not name: the owner typed it (a newer model), so it is custom, not dead. */
const customClaude = (value: string): string | undefined => { const bare = value.startsWith('claude-cli:') ? value.slice('claude-cli:'.length) : ''; return isVersionedClaudeId(bare) ? bare : undefined }

/** `empty`: groups were given and none holds a model (the "none"/default options do not count). `currentLabel`: set for a stored value outside the list. */
export function pickerState(value: string, options: readonly ModelPickerOption[], groups?: Groups, nameOf?: (id: string) => string | undefined) {
  const flat = [...options, ...(groups ?? []).flatMap((g) => g.options)]
  const known = !value || flat.some((o) => o.id === value)
  const typed = known ? undefined : customClaude(value)
  return { known, empty: !!groups && !groups.some((g) => g.options.length), currentLabel: known ? undefined : typed ? `${nameOf?.(value) ?? claudeLabel(typed)} (${t('custom')})` : `${nameOf?.(value) ?? value} (not connected)` }
}

/** A typed id as the stored '<provider>:<id>', or an error line. */
export const readCustom = (raw: string): { id: string } | { error: string } => {
  const id = customModelId(raw)
  return id ? { id } : { error: t('Type a model id such as claude-opus-5-6, or provider:model.') }
}

export function ModelPicker({ id, label, value, options, groups, onChange, nameOf, custom }: {
  id?: string
  label: string
  value: string
  options: readonly ModelPickerOption[]
  groups?: Groups
  onChange(id: string): void
  /** Friendly name for a stored id that is no longer usable. */
  nameOf?(id: string): string | undefined
  /** Offer "Custom model id…": the list is discovery, so a newer id it has not caught up with can still be picked. */
  custom?: boolean
}) {
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const flat = [...options, ...(groups ?? []).flatMap((g) => g.options)]
  const { known, empty, currentLabel } = pickerState(value, options, groups, nameOf)
  const show = (o: ModelPickerOption) => `${o.label}${o.tag ? ` · ${o.tag}` : ''}`
  const row = (o: ModelPickerOption) => <option key={o.id} value={o.id}>{show(o)}</option>
  const use = () => { const r = readCustom(text); if ('error' in r) { setError(r.error); return } setTyping(false); setText(''); setError(''); onChange(r.id) }
  const select = (
    <select id={id} aria-label={label} title={known ? show(flat.find((o) => o.id === value) ?? { id: value, label: value }) : currentLabel} value={value}
      onChange={(e) => { if (e.target.value === CUSTOM_ROW) { setTyping(true); setText(customClaude(value) ?? ''); return } onChange(e.target.value) }}>
      {!known ? <option value={value}>{currentLabel}</option> : null}
      {options.map(row)}
      {groups?.map((g) => <optgroup key={g.label} label={g.label}>{g.options.map(row)}</optgroup>)}
      {custom ? <option value={CUSTOM_ROW}>{t('Custom model id…')}</option> : null}
    </select>
  )
  const field = typing ? (
    <span className="stack gap">
      <span className="row gap">
        <input aria-label={t('Custom model id')} placeholder="claude-opus-5-6" value={text} autoFocus spellCheck={false}
          onChange={(e) => { setText(e.target.value); setError('') }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); use() } else if (e.key === 'Escape') { e.preventDefault(); setTyping(false); setError('') } }} />
        <Button size="sm" variant="primary" onClick={use}>{t('Use')}</Button>
        <Button size="sm" variant="ghost" onClick={() => { setTyping(false); setError('') }}>{t('Cancel')}</Button>
      </span>
      {error ? <span className="hint" role="alert">{error}</span> : null}
    </span>
  ) : null
  if (!empty) return field ? <span className="stack gap">{select}{field}</span> : select
  return <span className="row gap">{select}<button type="button" className="link-btn" onClick={() => emit('navigate', 'settings:models')}>{t('Connect a model provider')}</button></span>
}
