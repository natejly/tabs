import { t } from '../../../../shared/i18n'
import { codeModel, idName, namesOf } from '../../lib/modelDisplay'

type Listed = { id: string; label: string; /** The exact model a short name stands for (protocol CodeCaps.models). */ resolved?: string }
type Engine = { id: string; label: string }
/** A coding engine as the model lists need it. */
export interface ModelSource extends Engine { ready: boolean; models: readonly (Listed & { isDefault?: boolean })[] }
export interface ModelRow { engine: string; id: string; name: string; isDefault: boolean; /** The engine, said only when another engine lists a model of the same name. */ via?: string }

const MILLION = /\[1m\]$/i
const plain = (id: string): string => id.replace(MILLION, '')
const isDefault = (m: Listed): boolean => m.id === 'default' || m.label === 'Default'
/** The row a session's model is on: its own id, or the short name that stands for it (a running session says "claude-opus-5-6", the list "opus"). A row that names the model goes before Default. */
export function rowOf<T extends { id: string; resolved?: string }>(models: readonly T[], model: string | undefined): T | undefined {
  if (!model) return undefined
  const named = models.filter((m) => m.id !== 'default')
  return models.find((m) => m.id === model) ?? named.find((m) => m.resolved === model) ?? named.find((m) => plain(m.id) === plain(model) || (m.resolved && plain(m.resolved) === plain(model)))
}

const FAMILY: Record<string, string> = { 'claude-code': 'Claude', codex: 'GPT' }
/** Default when nobody says what it runs: its family (or, for an engine with no family of its own, the engine). */
const unknown = (engine: Engine): string => t('{family} (default)', { family: FAMILY[engine.id] ?? engine.label })

/** Every row's own name but Default's. A short name carries the version it stands for ("opus" -> "Opus 5.6"); an Other agent's "model" is the agent, whose name is its own. */
const rowNames = (engine: Engine, models: readonly Listed[]): Map<string, string> => {
  const rows = models.filter((m) => !isDefault(m))
  return engine.id === 'acp' ? new Map(rows.map((m) => [m.id, m.label])) : namesOf(rows, (m) => { const name = codeModel(m.id, m.label); return m.resolved && !/\d/.test(name) ? codeModel(m.resolved, name) : name }, (m) => m.resolved ?? m.id)
}
/** An exact model id by its row's name; one no row stands for, in words. */
function idIn(id: string, models: readonly Listed[], names: Map<string, string>): string {
  const r = rowOf(models.filter((m) => !isDefault(m)), id)
  if (!r) return idName(id)
  return r.id === id || r.resolved === id ? names.get(r.id)! : MILLION.test(id) ? `${names.get(r.id)!} (1M)` : idName(id)
}

/** The model a session or a start is on, for a button: `model` is its id. Default (or none) is the model it runs. */
export function modelName(engine: Engine, model: string | undefined, models: readonly Listed[] = []): string {
  const names = rowNames(engine, models), row = models.find((m) => m.id === model)
  if (model && model !== 'default' && !(row && isDefault(row))) return idIn(model, models, names)
  const runs = (row ?? models.find((m) => m.id === 'default'))?.resolved
  return runs ? idIn(runs, models, names) : unknown(engine)
}
/** Default as a list says it, beside the model it runs. */
export function defaultName(engine: Engine, models: readonly Listed[], id = 'default'): string {
  return models.find((m) => m.id === id)?.resolved ? t('Default ({model})', { model: modelName(engine, id, models) }) : unknown(engine)
}

/** The engine as it is in one project: Default there can be another model. */
export const engineIn = <T extends { models: readonly Listed[]; defaultIn?: Record<string, string> }>(e: T, folder: string | undefined): T => {
  const runs = folder && e.defaultIn?.[folder]
  return runs ? { ...e, models: e.models.map((m) => (m.id === 'default' ? { ...m, resolved: runs } : m)) } : e
}

/** Every model of the engines that can run, `first`'s ahead: one list of models, with no harness to choose first. */
export function modelRows(engines: readonly ModelSource[], first: string): ModelRow[] {
  const from = engines.filter((e) => e.ready)
  const rows = [...from.filter((e) => e.id === first), ...from.filter((e) => e.id !== first)].flatMap((e) => { const names = rowNames(e, e.models); return e.models.map((m) => ({ engine: e.id, id: m.id, name: names.get(m.id) ?? defaultName(e, e.models, m.id), isDefault: !!m.isDefault, of: e.label })) })
  return rows.map(({ of, ...r }) => ({ ...r, ...(rows.some((o) => o.engine !== r.engine && o.name === r.name) ? { via: of } : {}) }))
}
