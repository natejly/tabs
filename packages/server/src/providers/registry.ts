import type { CustomProvider, ModelInfo, ModelOverride } from '@boathouse/protocol'

// Process-wide view of the owner's custom providers, per-model overrides and the last model lists, so the pure
// helpers (splitModel, priceOf, capsOf) can stay synchronous. SettingsStore.get() refreshes the first two on every read.
// ponytail: one data root per process; a second SettingsStore in the same process would overwrite it (tests only).
let custom = new Map<string, CustomProvider>()
let overrides: Record<string, ModelOverride> = {}
const listed = new Map<string, ModelInfo>()

export function setModelConfig(list: CustomProvider[] | undefined, over: Record<string, ModelOverride> | undefined): void {
  custom = new Map((list ?? []).map((p) => [p.id, p]))
  overrides = over ?? {}
}
export const customProvider = (id: string): CustomProvider | undefined => custom.get(id)
export const overrideOf = (model: string): ModelOverride | undefined => overrides[model]
/** Remember what a provider's model list said (context window, vision, price) for capsOf. */
export function noteModels(models: ModelInfo[]): void { for (const m of models) listed.set(m.id, m) }
export const listedModel = (model: string): ModelInfo | undefined => listed.get(model)
/** The models one provider last listed (empty when nothing was fetched yet), in the order they were noted. Ids are the full `provider:id`. */
export const listedFor = (provider: string): ModelInfo[] => [...listed.values()].filter((m) => m.id.startsWith(`${provider}:`))
/** Test hook: forget every noted model list. */
export const clearListedForTest = (): void => listed.clear()
