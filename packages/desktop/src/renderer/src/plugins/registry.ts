import type { DesktopPlugin } from '../lib/pluginHost'

/** What a plugins/<id>/index.ts may export. Pure data, no React: visibility.ts imports this. */
export type PluginModule = {
  id: string
  /** Widget types that are owner decisions (shown in simple chat). */
  decisionWidgets?: string[]
  /** Tool name -> icon name for its tool cards (rendered before any plugin list is fetched). */
  toolIcons?: Record<string, string>
  /** Desktop contributions (screens, settings, More entry, main-process hooks). */
  desktop?: DesktopPlugin
  /** Registration order of `desktop`, which sets More-menu and panel order. Lower first; missing sorts last. */
  desktopOrder?: number
}

/** Pure part of the registry: merge plugin modules' decision widget types. */
export const collect = (mods: PluginModule[]): Set<string> => new Set(mods.flatMap((m) => m.decisionWidgets ?? []))
export const collectToolIcons = (mods: PluginModule[]): Record<string, string> => Object.assign({}, ...mods.map((m) => m.toolIcons ?? {}))

/** Desktop plugins in registration order (stable for ties). */
export const collectDesktop = (mods: PluginModule[]): DesktopPlugin[] =>
  mods.flatMap((m, i) => (m.desktop ? [{ d: m.desktop, o: m.desktopOrder ?? Infinity, i }] : [])).sort((a, b) => (a.o === b.o ? a.i - b.i : a.o < b.o ? -1 : 1)).map((x) => x.d)

// Eager: visibility checks are synchronous. import.meta.glob is vite-only, so node (tsx tests, server tsc) falls back to the pilot plugin.
import computer from './computer'
import files from './files'
import google from './google'
import memory from './memory'
import meetings from './meetings'
import chromeimport from './chromeimport'
import coding from './coding'
import avatar from './avatar'
import steerplan from './steerplan'
import library from './library'
import botcomputer from './botcomputer'
import watches from './watches'
import devicepanel from './devicepanel'
import pulls from './pulls'
function mods(): PluginModule[] {
  // @ts-ignore server tsc reaches this file without vite/client types
  try { return Object.values(import.meta.glob<{ default: PluginModule }>('./*/index.ts', { eager: true })).map((m) => m.default) } catch { return [computer, files, google, memory, meetings, chromeimport, coding, avatar, steerplan, library, botcomputer, watches, devicepanel, pulls] }
}
export const pluginDecisionWidgets = collect(mods())
export const pluginToolIcons = collectToolIcons(mods())
export const pluginDesktops = collectDesktop(mods())
