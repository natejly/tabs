import type { PluginManifest } from '../types.js'
import { widgetRoutes } from './routes.js'
import { widgetTools } from './tools.js'
import { widgetsOf } from './store.js'

const TYPE = 'homewidgets.card'
const GUIDE = 'Home Screen widgets: widget_set makes a glanceable phone widget (text, metrics, gauges, checklists, counters, buttons) and posts a card with "Add to Home Screen". widget_list shows them, including what the owner ticked or counted on the phone; widget_delete removes one you made. A widget shows what you last wrote; to refresh it on a schedule, make a routine that calls widget_set with its id.'

const homewidgets: PluginManifest = {
  id: 'homewidgets',
  name: 'Home Screen widgets',
  icon: 'layout',
  version: '1.0.0',
  description: 'Bots make small phone widgets (text, gauges, checklists, counters, buttons) you can put on your iPhone Home Screen. Preview: needs a signed phone build.',
  tools: widgetTools,
  hot: [],
  outbound: [],
  collections: ['homewidgets'],
  defaultEnabled: false, // the flag: off until the owner turns the plugin on
  guide: GUIDE,
  routes: widgetRoutes,
  onAgentDelete: (ctx, id) => widgetsOf(ctx).delByAgent(id),
  client: { ios: 'generic' },
  widgets: {
    [TYPE]: {
      parse: (d) => { const o = d as { id?: unknown; title?: unknown }; if (typeof o?.id !== 'string' || typeof o.title !== 'string') throw new Error('bad widget card'); return { id: o.id, title: o.title } },
      actions: { add: { run: async () => ({ note: 'On your iPhone: open Tabs, then Settings > Home Screen widgets. Long-press the Home Screen, add the Custom Widget from Tabs, edit it and pick this widget by title.' }) } },
    },
  },
  cards: { [TYPE]: { model: (d) => { const w = d as { title: string }; return { title: w.title, chip: 'Home Screen widget', lines: ['Add it from your iPhone.'], rows: [], actions: [{ label: 'Add to Home Screen', action: 'add', primary: true }] } } } },
}
export default homewidgets
