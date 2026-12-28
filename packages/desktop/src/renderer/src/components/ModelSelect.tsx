import type { ProviderInfo } from '@tabs/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useAppOptional } from '../context'
import { ModelPicker, type ModelPickerOption } from './ModelPicker'
import { t } from '../../../shared/i18n'
import { listedName, namesOf } from '../lib/modelDisplay'

/** The server's name, set once the app learns it (context.tsx). */
const host = { name: 'the server' }
export const setModelsHost = (name: string): void => { host.name = name }
const PAY = {
  plan: { get label() { return t('Your ChatGPT plan') }, tag: 'ChatGPT plan' },
  claude: { get label() { return t('Your Claude plan') }, tag: 'Claude plan' },
  cursor: { get label() { return t('Cursor') }, tag: 'Cursor' }, // a coding CLI on its own sign-in: no plan row of ours, so never under "Your ChatGPT plan" or "API key"
  grok: { get label() { return t('Grok') }, tag: 'Grok' },
  key: { get label() { return t('API key (pay per use)') }, tag: 'API key' },
  get local() { return { label: `On ${host.name} (free)`, tag: `On ${host.name}` } }, // models run on the server's computer
} as const
type Pay = keyof typeof PAY
/** Tag text is built from the server's name, so callers ask here instead of comparing strings. */
export const isLocalTag = (tag?: string): boolean => tag === PAY.local.tag
export const hostName = (): string => host.name

/** The composer's rail route of a picker row. A `cursor:` or `grok:` id runs its own CLI: the id decides, whatever the tag says, so it never lands on the ChatGPT or API-key route. */
export function routeOf(o: ModelPickerOption): string {
  const prefix = o.id.slice(0, o.id.indexOf(':'))
  if (prefix === 'cursor' || prefix === 'grok') return prefix
  return o.tag === PAY.claude.tag ? 'claude-cli' : o.tag === PAY.plan.tag ? 'chatgpt' : isLocalTag(o.tag) ? 'local' : prefix
}

/** One row per model. A model on both the plan and a key is listed once, under the plan. */
/** Every model's name, by id, the same in lists, buttons and reports. Same names are told apart within a provider (another provider's row says whose it is). */
const named = new WeakMap<ProviderInfo[], Map<string, string>>()
function listNames(list: ProviderInfo[]): Map<string, string> {
  let all = named.get(list)
  if (!all) named.set(list, all = new Map(list.flatMap((p) => [...namesOf([...p.models, ...(p.unavailable ?? [])], (m) => listedName(m.id, m.label))]).reverse())) // reversed: the first provider that lists an id names it
  return all
}

export function groupModels(list: ProviderInfo[], price = false): { label: string; options: ModelPickerOption[] }[] {
  const buckets: Record<Pay, ModelPickerOption[]> = { plan: [], claude: [], cursor: [], grok: [], key: [], local: [] }
  const seen = new Set<string>()
  const names = listNames(list)
  const take = (id: string, group: Pay, priceText?: string) => {
    if (!id || seen.has(id)) return
    seen.add(id)
    const label = names.get(id)!
    buckets[group].push({ id, label: price && priceText ? `${label} · ${priceText}` : label, tag: PAY[group].tag })
  }
  for (const p of list) for (const m of p.models) if (m.pays === 'plan') take(m.id, p.id === 'claude-cli' ? 'claude' : 'plan', m.price)
  for (const p of list) {
    if (p.id !== 'local' && !p.connected && !p.custom) continue // a custom provider's hand-added models stay pickable when its list cannot be read
    if (p.id === 'local' && !p.connected) continue
    for (const m of p.models) {
      if (m.pays === 'plan') continue
      take(m.id, p.id === 'cursor' ? 'cursor' : p.id === 'grok' ? 'grok' : p.id === 'local' || m.pays === 'local' ? 'local' : 'key', m.price)
    }
  }
  return (['plan', 'claude', 'cursor', 'grok', 'key', 'local'] as const).filter((g) => buckets[g].length).map((g) => ({ label: PAY[g].label, options: buckets[g] }))
}

/** Friendly name for a stored id, including models the owner cannot use right now (for "(not connected)"). */
export const modelName = (list: ProviderInfo[]) => (id: string): string | undefined => listNames(list).get(id)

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
    if (m) return `${listNames(list!).get(m.id)!} · ${p.name}`
  }
  return full.slice(full.indexOf(':') + 1)
}

/** One dropdown grouped by connected provider. `none` adds a first "Use default" option (value ''). */
export function ModelSelect({ id, list, value, onChange, none, label, saysOff }: {
  id?: string; list: ProviderInfo[]; value: string; onChange(v: string): void; none?: string; label?: string; saysOff?: boolean
}) {
  const devMode = useAppOptional()?.devMode ?? false
  const cur = value && !value.includes(':') ? `anthropic:${value}` : value
  return (
    <ModelPicker id={id} label={label ?? t('Model')} value={cur} onChange={onChange}
      options={none ? [{ id: '', label: none }] : []}
      groups={groupModels(list, devMode)} nameOf={modelName(list)} saysOff={saysOff} />
  )
}

/** Model picker; while the provider list is unavailable it shows the stored value in a disabled select (never a free-text field). */
export function ModelField({ id, value, onChange, none, label }: { id?: string; value: string; onChange(v: string): void; none?: string; label?: string }) {
  const { list } = useProviders()
  if (!list) return <select id={id} aria-label={label} value={value} disabled><option value={value}>{value || none || t('Models unavailable')}</option></select>
  return <ModelSelect id={id} list={list} value={value} onChange={onChange} none={none} label={label} />
}
