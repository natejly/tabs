/** A model as the start-engines list gives it. */
export interface EngineModel { id: string; label: string; isDefault?: boolean }

/**
 * The models a Bot can pick as its coding model for an engine: that engine's own list, minus the `default` pseudo-model (the empty "Engine default" option is that choice).
 * A stored value the list does not have (the list is not loaded yet, or the CLI stopped listing it) stays visible, so the select never shows a blank for something that is saved.
 */
export function codingModelOptions(current: string, models: readonly EngineModel[] | undefined): EngineModel[] {
  const list = (models ?? []).filter((m) => m.id !== 'default')
  return current && current !== 'default' && !list.some((m) => m.id === current) ? [{ id: current, label: current }, ...list] : list
}

/** After the engine changes: the coding model stays only when the new engine's list has it. (No list yet = not in it: an id of one CLI is never sent to another.) */
export const keepCodingModel = (current: string, models: readonly EngineModel[] | undefined): string => (current && models?.some((m) => m.id === current) ? current : '')
