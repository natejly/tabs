import type { ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useAppOptional } from '../context'
import { ModelPicker, type ModelPickerOption } from './ModelPicker'

/** Plain names for the compact picker. Prices only when Tweaker mode asks for them. */
export function modelOptions(list: ProviderInfo[], price = false): ModelPickerOption[] {
  return list.filter((p) => p.connected && p.models.length).flatMap((p) => p.models.map((m) => ({
    id: m.id, label: price && m.price ? `${m.label} · ${m.price}` : m.label,
  })))
}

/** Providers + their models from the server; `list` is null until loaded and stays null if the server can't say. */
export function useProviders() {
  const [list, setList] = useState<ProviderInfo[] | null>(null)
  const reload = useCallback(() => api.providers().then(setList).catch(() => setList(null)), [])
  useEffect(() => { void reload() }, [reload])
  return { list, reload }
}

/** "Claude Sonnet 5.5 · Anthropic" for a stored '<provider>:<id>' (raw id if unknown). */
export function modelLine(list: ProviderInfo[] | null, value: string): string {
  const full = value.includes(':') ? value : `anthropic:${value}`
  for (const p of list ?? []) {
    const m = p.models.find((x) => x.id === full)
    if (m) return `${m.label} · ${p.name}`
  }
  return full.slice(full.indexOf(':') + 1)
}

/** One dropdown grouped by connected provider. `none` adds a first "Use default" option (value ''). */
export function ModelSelect({ id, list, value, onChange, none, label }: {
  id?: string; list: ProviderInfo[]; value: string; onChange(v: string): void; none?: string; label?: string
}) {
  const advancedMode = useAppOptional()?.advancedMode ?? false
  const groups = list.filter((p) => p.connected && p.models.length)
  const known = new Set(groups.flatMap((p) => p.models.map((m) => m.id)))
  const cur = value && !value.includes(':') ? `anthropic:${value}` : value
  return (
    <select id={id} aria-label={label} value={cur} onChange={(e) => onChange(e.target.value)}>
      {none && <option value="">{none}</option>}
      {cur && !known.has(cur) && <option value={cur}>Unknown ({cur})</option>}
      {groups.flatMap((p) => (['latest', 'older', undefined] as const).map((g) => ({ p, g, ms: p.models.filter((m) => m.group === g) })).filter((x) => x.ms.length).map(({ p, g, ms }) => (
        <optgroup key={`${p.id}-${g}`} label={g ? `${p.name} · ${g === 'latest' ? 'Latest' : 'Older'}` : p.name}>
          {ms.map((m) => <option key={m.id} value={m.id}>{m.label}{m.hint ? ` · ${m.hint}` : ''}{advancedMode && m.price ? ` · ${m.price}` : ''}</option>)}
        </optgroup>
      )))}
    </select>
  )
}

/** Model picker; while the provider list is unavailable it shows the stored value in a disabled select (never a free-text field). */
export function ModelField({ id, value, onChange, none, label }: { id?: string; value: string; onChange(v: string): void; none?: string; label?: string }) {
  const advancedMode = useAppOptional()?.advancedMode ?? false
  const { list } = useProviders()
  if (!list) return <select id={id} aria-label={label} value={value} disabled><option value={value}>{value || none || 'Models unavailable'}</option></select>
  if (!advancedMode) {
    const options = modelOptions(list)
    return <ModelPicker id={id} label={label ?? 'Model'} value={value} options={none ? [{ id: '', label: none }, ...options] : options} onChange={onChange} />
  }
  return <ModelSelect id={id} list={list} value={value} onChange={onChange} none={none} label={label} />
}
