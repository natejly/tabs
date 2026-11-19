import type { ProviderInfo, QuickCheckModel } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useAppOptional } from '../context'
import { ModelPicker, type ModelPickerOption } from './ModelPicker'

const PAY = {
  plan: { label: 'Your ChatGPT plan', tag: 'ChatGPT plan' },
  claude: { label: 'Your Claude plan', tag: 'Claude plan' },
  key: { label: 'API key (pay per use)', tag: 'API key' },
  local: { label: 'On this Mac (free)', tag: 'On this Mac' },
} as const
type Pay = keyof typeof PAY

/** One row per model. A model on both the plan and a key is listed once, under the plan. */
export function groupModels(list: ProviderInfo[], price = false): { label: string; options: ModelPickerOption[] }[] {
  const buckets: Record<Pay, ModelPickerOption[]> = { plan: [], claude: [], key: [], local: [] }
  const seen = new Set<string>()
  const take = (id: string, label: string, group: Pay, priceText?: string) => {
    if (!id || seen.has(id)) return
    seen.add(id)
    buckets[group].push({ id, label: price && priceText ? `${label} · ${priceText}` : label, tag: PAY[group].tag })
  }
  for (const p of list) for (const m of p.models) if (m.pays === 'plan') take(m.id, m.label, p.id === 'claude-cli' ? 'claude' : 'plan', m.price)
  for (const p of list) {
    if (p.id !== 'local' && !p.connected && !p.custom) continue // a custom provider's hand-added models stay pickable when its list cannot be read
    if (p.id === 'local' && !p.connected) continue
    for (const m of p.models) {
      if (m.pays === 'plan') continue
      take(m.id, m.label, p.id === 'local' || m.pays === 'local' ? 'local' : 'key', m.price)
    }
  }
  const out = (['plan', 'claude', 'key', 'local'] as const).filter((g) => buckets[g].length).map((g) => ({ label: PAY[g].label, options: buckets[g] }))
  // Models a key would unlock: shown, never selectable. A model already offered above is not repeated.
  const locked: ModelPickerOption[] = []
  const lockedCli: ModelPickerOption[] = [] // the Claude plan is not ready: the row says why
  for (const p of list) for (const m of p.unavailable ?? []) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    ;(p.id === 'claude-cli' ? lockedCli : locked).push({ id: m.id, label: m.label, tag: p.id === 'claude-cli' ? PAY.claude.tag : p.name, disabled: true, reason: m.unavailable })
  }
  return [...out, ...(lockedCli.length ? [{ label: 'Claude plan (not ready)', options: lockedCli }] : []), ...(locked.length ? [{ label: 'Needs an API key', options: locked }] : [])]
}

/** Quick-check rows in the same three groups. A plan model is not repeated under the key. */
export function groupQuick(models: readonly QuickCheckModel[], planIds: ReadonlySet<string>, localOk: boolean): { label: string; options: ModelPickerOption[] }[] {
  const rows = models.map((m) => {
    const local = m.id.startsWith('local:')
    const plan = planIds.has(m.id)
    const group: Pay = local ? 'local' : plan ? (m.id.startsWith('claude-cli:') ? 'claude' : 'plan') : 'key'
    return { id: m.id, label: m.label, tag: PAY[group].tag, group, disabled: local ? !localOk : !!m.unavailable, reason: local && !localOk ? 'Not running' : m.unavailable }
  })
  return (['plan', 'claude', 'key', 'local'] as const).map((g) => ({ label: PAY[g].label, options: rows.filter((r) => r.group === g) })).filter((g) => g.options.length)
}

/** Plain names for the compact picker. Prices only when Dev mode asks for them. */
export function modelOptions(list: ProviderInfo[], price = false): ModelPickerOption[] {
  return groupModels(list, price).flatMap((g) => g.options)
}

const PROVIDERS_CHANGED = 'boathouse:providers-changed'
/** Providers + their models from the server; `list` is null until loaded and stays null if the server can't say. */
export function useProviders() {
  const [list, setList] = useState<ProviderInfo[] | null>(null)
  const refresh = useCallback(() => api.providers().then(setList).catch(() => setList(null)), [])
  // Every picker on the page shares one truth: whoever changes a provider (add, edit, remove, key) tells the others to refetch.
  const reload = useCallback(() => refresh().then(() => { window.dispatchEvent(new Event(PROVIDERS_CHANGED)) }), [refresh])
  useEffect(() => {
    void refresh()
    const h = () => void refresh()
    window.addEventListener(PROVIDERS_CHANGED, h)
    return () => window.removeEventListener(PROVIDERS_CHANGED, h)
  }, [refresh])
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
  const devMode = useAppOptional()?.devMode ?? false
  const cur = value && !value.includes(':') ? `anthropic:${value}` : value
  return (
    <ModelPicker id={id} label={label ?? 'Model'} value={cur} onChange={onChange}
      options={none ? [{ id: '', label: none }] : []}
      groups={groupModels(list, devMode)} />
  )
}

/** Model picker; while the provider list is unavailable it shows the stored value in a disabled select (never a free-text field). */
export function ModelField({ id, value, onChange, none, label }: { id?: string; value: string; onChange(v: string): void; none?: string; label?: string }) {
  const { list } = useProviders()
  if (!list) return <select id={id} aria-label={label} value={value} disabled><option value={value}>{value || none || 'Models unavailable'}</option></select>
  return <ModelSelect id={id} list={list} value={value} onChange={onChange} none={none} label={label} />
}
