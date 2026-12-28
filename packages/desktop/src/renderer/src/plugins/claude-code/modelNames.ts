import { t } from '../../../../shared/i18n'
import { modelDisplay } from '../../lib/modelDisplay'

type Listed = { id: string; label: string; /** The exact model a short name stands for (protocol CodeCaps.models). */ resolved?: string }
/** A coding engine as the model lists need it. */
export interface ModelSource { id: string; label: string; ready: boolean; models: readonly (Listed & { isDefault?: boolean })[] }
export interface ModelRow { engine: string; id: string; name: string; isDefault: boolean; /** The engine, said only when another engine lists a model of the same name. */ via?: string }

const plain = (id: string): string => id.replace(/\[1m\]$/i, '')
/** The row a session's model is on: its own id, or the short name that stands for it (a running session says "claude-opus-5-6", the list "opus"). A row that names the model goes before Default. */
export function rowOf<T extends { id: string; resolved?: string }>(models: readonly T[], model: string | undefined): T | undefined {
  if (!model) return undefined
  const named = models.filter((m) => m.id !== 'default')
  return models.find((m) => m.id === model) ?? named.find((m) => m.resolved === model) ?? named.find((m) => plain(m.id) === plain(model) || (m.resolved && plain(m.resolved) === plain(model)))
}

const FAMILY: Record<string, string> = { 'claude-code': 'Claude', codex: 'GPT' }
const isDefault = (m: Listed | undefined): boolean => !m || m.id === 'default' || m.label === 'Default'
/** The model behind the Default row, when the engine says. */
const behind = (m: Listed | undefined, models: readonly Listed[]): string | undefined => (m?.resolved ? modelDisplay(m.resolved, rowOf(models.filter((x) => x.id !== 'default'), m.resolved)?.label) : undefined)
const unknown = (engine: { id: string; label: string }): string => t('{family} (default)', { family: FAMILY[engine.id] ?? engine.label })

/** The model's own name, for a button: Default is the model it runs. When nobody says which, it carries its family (or, for an engine with no family of its own, the engine). */
export const modelName = (engine: { id: string; label: string }, m: Listed | undefined, models: readonly Listed[] = []): string =>
  isDefault(m) ? behind(m ?? models.find((x) => x.id === 'default'), models) ?? unknown(engine) : engine.id === 'acp' ? m!.label : modelDisplay(m!.id, m!.label) // an Other agent's "model" is the agent, whose name is its own
/** The same in a list, where Default stands beside the model it runs. */
export function rowName(engine: { id: string; label: string }, m: Listed | undefined, models: readonly Listed[]): string {
  const runs = isDefault(m) ? behind(m, models) : undefined
  return runs ? t('Default ({model})', { model: runs }) : modelName(engine, m, models)
}

/** Every model of the engines that can run, `first`'s ahead: one list of models, with no harness to choose first. */
export function modelRows(engines: readonly ModelSource[], first: string): ModelRow[] {
  const from = engines.filter((e) => e.ready)
  const rows = [...from.filter((e) => e.id === first), ...from.filter((e) => e.id !== first)].flatMap((e) => e.models.map((m) => ({ engine: e.id, id: m.id, name: rowName(e, m, e.models), isDefault: !!m.isDefault, of: e.label })))
  return rows.map(({ of, ...r }) => ({ ...r, ...(rows.some((o) => o.engine !== r.engine && o.name === r.name) ? { via: of } : {}) }))
}
