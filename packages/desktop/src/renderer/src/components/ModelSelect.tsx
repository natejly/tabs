import { QUICK_CHECK_MODELS, type ProviderInfo, type QuickCheckModel } from '@boathouse/protocol'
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
  return (['plan', 'claude', 'key', 'local'] as const).filter((g) => buckets[g].length).map((g) => ({ label: PAY[g].label, options: buckets[g] }))
}

/** Quick-check rows in the same groups. OpenAI rows (decisions: and openai:) run on an OpenAI key or the ChatGPT plan (server decisions.ts quickCheckEngine), so both need the same access. */
export function groupQuick(models: readonly QuickCheckModel[], list: ProviderInfo[], localOk: boolean): { label: string; options: ModelPickerOption[] }[] {
  const oa = list.find((p) => p.id === 'openai')
  const planIds = new Set(list.flatMap((p) => p.models.filter((m) => m.pays === 'plan').map((m) => m.id)))
  const openaiOk = !!oa && (oa.connected || oa.models.some((m) => m.pays === 'plan'))
  const rows = models.flatMap((m) => {
    const local = m.id.startsWith('local:')
    if (local ? !localOk : m.unavailable || !openaiOk) return [] // only usable models are listed
    const group: Pay = local ? 'local' : planIds.has(m.id) ? (m.id.startsWith('claude-cli:') ? 'claude' : 'plan') : 'key'
    return [{ id: m.id, label: m.label, tag: PAY[group].tag, group }]
  })
  return (['plan', 'claude', 'key', 'local'] as const).map((g) => ({ label: PAY[g].label, options: rows.filter((r) => r.group === g) })).filter((g) => g.options.length)
}

/** Friendly name for a stored id, including models the owner cannot use right now (for "(not connected)"). */
export const modelName = (list: ProviderInfo[]) => (id: string): string | undefined =>
  list.flatMap((p) => [...p.models, ...(p.unavailable ?? [])]).find((m) => m.id === id)?.label ?? QUICK_CHECK_MODELS.find((m) => m.id === id)?.label

/** Plain names for the compact picker. Prices only when Dev mode asks for them. */
export function modelOptions(list: ProviderInfo[], price = false): ModelPickerOption[] {
  return groupModels(list, price).flatMap((g) => g.options)
}

const PROVIDERS_CHANGED = 'boathouse:providers-changed'
/** Tell every picker to refetch (a plan was connected or switched). */
export const providersChanged = (): void => { window.dispatchEvent(new Event(PROVIDERS_CHANGED)) }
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
      groups={groupModels(list, devMode)} nameOf={modelName(list)} />
  )
}

/** Model picker; while the provider list is unavailable it shows the stored value in a disabled select (never a free-text field). */
export function ModelField({ id, value, onChange, none, label }: { id?: string; value: string; onChange(v: string): void; none?: string; label?: string }) {
  const { list } = useProviders()
  if (!list) return <select id={id} aria-label={label} value={value} disabled><option value={value}>{value || none || 'Models unavailable'}</option></select>
  return <ModelSelect id={id} list={list} value={value} onChange={onChange} none={none} label={label} />
}
