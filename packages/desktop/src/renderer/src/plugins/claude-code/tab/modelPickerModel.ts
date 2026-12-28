import type { CodeSession } from '@tabs/protocol'

/** One coding engine as the picker's provider list shows it: its sign-in state comes from the New tab's engine check (`ready` = installed, on and signed in; `hint` says what is missing). */
export interface PickerEngine { id: string; label: string; ready: boolean; hint?: string; models: { id: string; label: string; resolved?: string }[] }
export interface PickerModel { id: string; label: string; fav: boolean; /** The exact model a short name stands for. */ resolved?: string; /** The engine that runs it, and its name when two engines list the same model. */ engine?: string; via?: string }

/** Older model families sit in a collapsed "Legacy" fold. By id, so a new family is never hidden by accident. */
const LEGACY = /(^|[:/\-.])(claude-3|claude-(opus|sonnet|haiku)-4(-\d{8})?$|claude-(opus|sonnet)-4-[01]\b|gpt-4|gpt-3|gpt-5(\.[0-3])?(-codex|-mini)?$|o1|o3|o4-mini|codex-mini)/i
export const isLegacyModel = (id: string): boolean => LEGACY.test(id)

/** A thread's provider locks at its first message; until then another provider can take it over (Continue on). A session that has turns, or runs now, keeps its engine. */
export const providerLocked = (s: Pick<CodeSession, 'turns' | 'state' | 'live'>): boolean => s.turns > 0 || s.state === 'running' || s.state === 'waiting' || s.state === 'queued'

/** The engine `dir` steps from `at` in the list (wrapping), or `at` when there is nowhere to go. */
export function stepEngine(ids: string[], at: string, dir: -1 | 1): string {
  if (ids.length < 2) return at
  const i = ids.indexOf(at)
  return ids[(i < 0 ? (dir > 0 ? 0 : ids.length - 1) : (i + dir + ids.length) % ids.length)]!
}

/** The rows under a search and the Legacy fold: favorites first, the current model and favorites never folded. A search lists matches flat. */
export function pickerSections(models: PickerModel[], q: string, current: string | undefined): { main: PickerModel[]; legacy: PickerModel[] } {
  const n = q.trim().toLowerCase()
  if (n) return { main: models.filter((m) => m.label.toLowerCase().includes(n) || m.id.toLowerCase().includes(n)), legacy: [] }
  const legacy = models.filter((m) => !m.fav && m.id !== current && isLegacyModel(m.id))
  return { main: models.filter((m) => !legacy.includes(m)), legacy }
}
