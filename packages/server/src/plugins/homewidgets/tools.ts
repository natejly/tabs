import { str, type ToolDef } from '../../tools/types.js'
import { MAX_WIDGETS } from './model.js'
import { listWidgets, setWidget, widgetsOf } from './store.js'

const GRAMMAR = 'Elements, top to bottom (1-12): {type:"text",text,style?:title|body|caption|metric,tone?}, {type:"gauge",label,value:0..1,valueText?,tone?}, {type:"list",items:[{text,detail?,done?}] (max 8),toggleable?}, {type:"counter",label,value:int,step?}, {type:"button",label,action}, {type:"row",items:[text|gauge|button] (1-4)}. A button action is {type:"url",url:"https://..."}, {type:"prompt",text} (messages this chat) or {type:"runTask",taskId} (runs one of your routines). tone is primary|secondary|accent|success|warning|danger. It is drawn, never run.'
export const widgetTools: ToolDef[] = [
  {
    name: 'widget_set', strictLast: true,
    description: `Make or replace a Home Screen widget for the owner's phone, and offer it in this chat with "Add to Home Screen". Pass id to replace one you made. ${GRAMMAR} Up to ${MAX_WIDGETS} widgets. A widget shows what you last wrote; to keep it fresh, make a routine that rewrites it.`,
    properties: { id: { type: 'string', description: 'Widget id to replace; omit to create' }, title: { type: 'string', description: 'Up to 60 characters' }, elements: { type: 'array', items: { type: 'object' }, description: 'See the tool description' } },
    required: ['title', 'elements'],
    summary: (i) => `Make widget: ${String(i.title ?? '').slice(0, 60)}`,
    async run(i, c) {
      const { w, created } = setWidget(c.ctx, c.t.agent.id, c.t.tSessionId, { id: typeof i.id === 'string' && i.id ? i.id : undefined, content: { title: i.title, elements: i.elements } })
      if (created) c.widget('homewidgets.card', { id: w.id, title: w.title }, `Widget "${w.title}": open this chat on your phone and tap Add to Home Screen.`)
      return `${created ? 'Created' : 'Updated'} widget ${w.id} "${w.title}".`
    },
  },
  {
    name: 'widget_list', readOnly: true, strictLast: true,
    description: 'List the Home Screen widgets, with their current content (checklist ticks and counters the owner changed on the phone are included).',
    properties: {}, required: [], summary: () => 'List widgets',
    async run(_i, c) { return JSON.stringify(listWidgets(c.ctx).map((w) => ({ id: w.id, title: w.title, mine: w.agentId === c.t.agent.id, elements: w.elements })), null, 1) },
  },
  {
    name: 'widget_delete', strictLast: true,
    description: 'Delete a Home Screen widget you made, by id.',
    properties: { id: { type: 'string', description: 'Widget id' } }, required: ['id'],
    summary: (i) => `Delete widget ${String(i.id ?? '').slice(0, 12)}`,
    async run(i, c) {
      const w = widgetsOf(c.ctx).get(str(i.id, 'id'))
      if (!w) return 'No such widget.'
      if (w.agentId !== c.t.agent.id) return 'That widget belongs to another Bot.'
      widgetsOf(c.ctx).del(w.id)
      return 'Deleted.'
    },
  },
]
