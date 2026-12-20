import type { CodeEngineId } from '@boathouse/protocol'
/** T3's send variants: ⌘↵ / ⌘⌥↵ start in the background or send and open the next draft; shift-clicked models fan one prompt out to several sessions. */
export interface VariantKey { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }
export type SendVariant = 'background' | 'next'

/** The variant a keydown means in the start box (⌘↵ or ⌘⌥↵: start in the background, the box stays open for the next one), else null. */
export function startVariant(e: VariantKey, mac: boolean): SendVariant | null {
  if (e.key !== 'Enter' || e.shiftKey || (mac ? e.ctrlKey : e.metaKey) || !(mac ? e.metaKey : e.ctrlKey)) return null
  return 'background'
}
/** The variant in a session's box: ⌘⌥↵ always sends and opens the next session; ⌘↵ does too when nothing is running (while running it stays "send now"). */
export function sessionVariant(e: VariantKey, mac: boolean, running: boolean): SendVariant | null {
  if (e.key !== 'Enter' || e.shiftKey || (mac ? e.ctrlKey : e.metaKey) || !(mac ? e.metaKey : e.ctrlKey)) return null
  return e.altKey || !running ? 'next' : null
}
/** One model of a fan-out: the engine and model id. */
export interface Pick { engine: CodeEngineId; model?: string }
export const samePick = (a: Pick, b: Pick): boolean => a.engine === b.engine && (a.model ?? '') === (b.model ?? '')
/** Shift-click on a model: toggles it in the extras (the primary pick is never an extra). */
export function toggleExtra(extras: readonly Pick[], primary: Pick, p: Pick): Pick[] {
  if (samePick(primary, p)) return [...extras]
  return extras.some((x) => samePick(x, p)) ? extras.filter((x) => !samePick(x, p)) : [...extras, p]
}
/** The group name for a fan-out: the prompt's first line, cut. */
export const groupName = (prompt: string): string => (prompt.trim().split('\n')[0] ?? '').slice(0, 48) || 'Several models'
