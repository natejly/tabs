/** What a plugins/<id>/index.ts may export. Pure data, no React: visibility.ts imports this. */
export type PluginModule = {
  id: string
  /** Widget types that are owner decisions (shown in simple chat). */
  decisionWidgets?: string[]
  /** Tool name -> icon name for its tool cards (rendered before any plugin list is fetched). */
  toolIcons?: Record<string, string>
}

/** Pure part of the registry: merge plugin modules' decision widget types. */
export const collect = (mods: PluginModule[]): Set<string> => new Set(mods.flatMap((m) => m.decisionWidgets ?? []))
export const collectToolIcons = (mods: PluginModule[]): Record<string, string> => Object.assign({}, ...mods.map((m) => m.toolIcons ?? {}))

// Eager: visibility checks are synchronous. import.meta.glob is vite-only, so node (tsx tests, server tsc) falls back to the pilot plugin.
import google from './google'
import memory from './memory'
function mods(): PluginModule[] {
  // @ts-ignore server tsc reaches this file without vite/client types
  try { return Object.values(import.meta.glob<{ default: PluginModule }>('./*/index.ts', { eager: true })).map((m) => m.default) } catch { return [google, memory] }
}
export const pluginDecisionWidgets = collect(mods())
export const pluginToolIcons = collectToolIcons(mods())
