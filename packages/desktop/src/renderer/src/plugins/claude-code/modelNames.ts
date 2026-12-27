import { t } from '../../../../shared/i18n'

/** A coding engine as the model lists need it. */
export interface ModelSource { id: string; label: string; ready: boolean; models: readonly { id: string; label: string; isDefault?: boolean }[] }
export interface ModelRow { engine: string; id: string; name: string; isDefault: boolean; /** The engine, said only when another engine lists a model of the same name. */ via?: string }

const FAMILY: Record<string, string> = { 'claude-code': 'Claude', codex: 'GPT' }
/** The model's own name. "Default" alone says nothing, so it carries its family (or, for an engine with no family of its own, the engine). */
export const modelName = (engine: { id: string; label: string }, m: { id: string; label: string } | undefined): string =>
  m && m.label !== 'Default' ? m.label : t('{family} (default)', { family: FAMILY[engine.id] ?? engine.label })

/** Every model of the engines that can run, `first`'s ahead: one list of models, with no harness to choose first. */
export function modelRows(engines: readonly ModelSource[], first: string): ModelRow[] {
  const from = engines.filter((e) => e.ready)
  const rows = [...from.filter((e) => e.id === first), ...from.filter((e) => e.id !== first)].flatMap((e) => e.models.map((m) => ({ engine: e.id, id: m.id, name: modelName(e, m), isDefault: !!m.isDefault, of: e.label })))
  return rows.map(({ of, ...r }) => ({ ...r, ...(rows.some((o) => o.engine !== r.engine && o.name === r.name) ? { via: of } : {}) }))
}
