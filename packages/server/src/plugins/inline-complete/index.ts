import { SILENT_BUDGET_SOURCES } from '../../claude.js'
import type { PluginManifest } from '../types.js'
import { DEFAULT_NEVER_IN } from './filters.js'
import { createEngine, ID, mountRoutes } from './route.js'
import { DEFAULT_DAILY_USD, SOURCE } from './spend.js'

/**
 * Inline completion, server side: one owner-only route that turns the text around the caret into a short continuation on the owner's chosen model,
 * plus the model list and a "test this model" call. No tools, no thread, no transcript row, no text kept or logged. The desktop owns every visible word.
 */
const inlineComplete: PluginManifest = {
  id: ID,
  name: 'Inline completion',
  icon: 'sparkles',
  version: '1.0.0',
  description: 'Ghost-text completion in text fields on the model the owner picks',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  halt: () => 0,
  settings: {
    fields: [
      { key: 'editors', kind: 'toggle', label: 'Editors', default: true },
      { key: 'composers', kind: 'toggle', label: 'Composers', default: true },
      { key: 'terminals', kind: 'select', label: 'Terminals', options: [{ value: 'off', label: 'Off' }, { value: 'history', label: 'From history' }], default: 'history' },
      { key: 'model', kind: 'text', label: 'Model', desc: 'Empty means Auto: a model running on this computer.', default: '' },
      { key: 'speed', kind: 'select', label: 'Speed', options: [{ value: 'fast', label: 'Fast' }, { value: 'balanced', label: 'Balanced' }, { value: 'frugal', label: 'Frugal' }], default: 'balanced' },
      { key: 'lines', kind: 'select', label: 'Lines', options: [{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }], default: 'two' },
      { key: 'acceptKey', kind: 'select', label: 'Accept with', options: [{ value: 'tab', label: 'Tab' }, { value: 'arrow', label: 'Right arrow' }], default: 'tab' },
      { key: 'dailyUsd', kind: 'number', label: 'Daily limit (USD)', desc: '0 turns the dollar limit off.', min: 0, max: 1000, default: DEFAULT_DAILY_USD },
      { key: 'neverIn', kind: 'text', label: 'Never complete in', desc: 'One file pattern per line.', multiline: true, default: DEFAULT_NEVER_IN },
      { key: 'announce', kind: 'toggle', label: 'Announce', default: true },
    ],
    devOnly: [],
  },
  routes(app, ctx) { mountRoutes(app, ctx, createEngine(ctx)) },
  // A refused budget for this source is silent: no audit row, no paused Bot, no alert (a completion is cosmetic).
  start() {
    const had = SILENT_BUDGET_SOURCES.has(SOURCE)
    SILENT_BUDGET_SOURCES.add(SOURCE)
    return () => { if (!had) SILENT_BUDGET_SOURCES.delete(SOURCE) }
  },
}

export default inlineComplete
