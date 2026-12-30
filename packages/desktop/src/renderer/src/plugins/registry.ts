import type { DesktopPlugin } from '../lib/pluginHost'

/** What a plugins/<id>/index.ts may export. Pure data, no React: visibility.ts imports this. */
export type PluginModule = {
  id: string
  /** Offer this built-in account setup alongside catalog connections. */
  integrationTitle?: string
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

// Eager: visibility checks are synchronous. import.meta.glob is vite-only, so node (tsx tests, server tsc) falls back to this list, which has every plugins/*/index.ts in the glob's (alphabetical) order; registry.test.ts fails when one is missing.
import acpEngine from './acp-engine'
import agents from './agents'
import avatar from './avatar'
import botcomputer from './botcomputer'
import chatprefs from './chatprefs'
import chromeimport from './chromeimport'
import claudeCode from './claude-code'
import claudePlan from './claude-plan'
import cloudsync from './cloudsync'
import codexCli from './codex-cli'
import coding from './coding'
import commands from './commands'
import computer from './computer'
import cursorCli from './cursor-cli'
import cursorEngine from './cursor-engine'
import devicepanel from './devicepanel'
import dictation from './dictation'
import files from './files'
import google from './google'
import grokCli from './grok-cli'
import handoff from './handoff'
import insight from './insight'
import issues from './issues'
import library from './library'
import meetings from './meetings'
import memory from './memory'
import missions from './missions'
import pulls from './pulls'
import screenagent from './screenagent'
import showtab from './showtab'
import steerplan from './steerplan'
import voice from './voice'
import waiting from './waiting'
import watches from './watches'
import workers from './workers'
import workflows from './workflows'
export const FALLBACK_MODULES: PluginModule[] = [acpEngine, agents, avatar, botcomputer, chatprefs, chromeimport, claudeCode, claudePlan, cloudsync, codexCli, coding, commands, computer, cursorCli, cursorEngine, devicepanel, dictation, files, google, grokCli, handoff, insight, issues, library, meetings, memory, missions, pulls, screenagent, showtab, steerplan, voice, waiting, watches, workers, workflows]
function mods(): PluginModule[] {
  // @ts-ignore server tsc reaches this file without vite/client types
  try { return Object.values(import.meta.glob<{ default: PluginModule }>('./*/index.ts', { eager: true })).map((m) => m.default) } catch { return FALLBACK_MODULES }
}
export const pluginDecisionWidgets = collect(mods())
export const pluginToolIcons = collectToolIcons(mods())
export const pluginDesktops = collectDesktop(mods())
export const builtInIntegrations = mods().flatMap((m) => m.integrationTitle ? [{ id: m.id, title: m.integrationTitle }] : [])
