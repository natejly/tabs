/** What a plugins/<id>/index.ts may export. Pure data, no React: visibility.ts imports this. */
export type PluginModule = {
  id: string
  /** Widget types that are owner decisions (shown in simple chat). */
  decisionWidgets?: string[]
}

/** Pure part of the registry: merge plugin modules' decision widget types. */
export const collect = (mods: PluginModule[]): Set<string> => new Set(mods.flatMap((m) => m.decisionWidgets ?? []))

// Eager: visibility checks are synchronous. import.meta.glob is vite-only, so node (tsx tests, server tsc) falls back to the pilot plugin.
import google from './google'
function mods(): PluginModule[] {
  // @ts-ignore server tsc reaches this file without vite/client types
  try { return Object.values(import.meta.glob<{ default: PluginModule }>('./*/index.ts', { eager: true })).map((m) => m.default) } catch { return [google] }
}
export const pluginDecisionWidgets = collect(mods())
