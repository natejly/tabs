import type { WorkflowSignalAddress } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { S, type ToolDef } from '../../tools/types.js'
import type { Engine } from './engine.js'
import { makeStore } from './store.js'

// What a Bot can do with signals and the store (P83). Offered only while the Labs flag is on; sending or writing asks like any automation change.
export const hooks: { engine?: (ctx: Ctx) => Engine } = {}
const on = (ctx: Ctx): boolean => ctx.settings.get().workflowsEnabled === true
const WHEN = { when: (ctx: Ctx) => on(ctx), whenNot: 'turned off in Settings > Labs > Workflows' }
const engine = (ctx: Ctx): Engine => { const e = hooks.engine?.(ctx); if (!e) throw new Error('Workflows are not started'); return e }
const json = (raw: unknown): unknown => { if (typeof raw !== 'string') return raw ?? null; try { return JSON.parse(raw) } catch { return raw } }

export const botTools: ToolDef[] = [
  {
    name: 'workflow_signal',
    description: 'Send a signal to a workflow run that waits for one. Address it by run id plus the wait name, or by workflow name plus channel (the oldest run waiting on that channel wakes; with none waiting, the signal is kept for 7 days). With all:true on a channel, every run waiting on it wakes and nothing is kept. Returns "delivered" or "buffered", or how many woke.',
    properties: { runId: S('Run id (with wait)'), wait: S('Name of the wait step in that run'), workflow: S('Workflow name (with channel)'), channel: S('Channel name'), all: { type: 'boolean', description: 'Wake every run waiting on the channel (workflow is then optional)' }, value: S('JSON value to deliver, as text; omit for null') },
    required: [],
    surface: 'automation_write',
    gateWhenTainted: true,
    summary: (i) => `Signal workflow ${i.runId ? `run ${i.runId} (${i.wait})` : `${i.workflow ?? 'any'} channel ${i.channel}`}`,
    ...WHEN,
    async run(i, c) {
      const e = engine(c.ctx), value = json(i.value)
      if (i.all === true) return `Woke ${e.signalAll({ channel: String(i.channel ?? ''), ...(i.workflow ? { workflow: String(i.workflow) } : {}) }, value)} run(s).`
      const address: WorkflowSignalAddress = i.runId ? { runId: String(i.runId), wait: String(i.wait ?? '') } : { workflow: String(i.workflow ?? ''), channel: String(i.channel ?? '') }
      return e.send(address, value)
    },
  },
  {
    name: 'workflow_store_read',
    description: 'Read the durable key-value store shared by all workflows. Give key for one value, or prefix (maybe empty) to list keys in order.',
    properties: { key: S('One key to read'), prefix: S('List every key starting with this') },
    required: [],
    readOnly: true,
    summary: (i) => `Read workflow store ${i.key ?? `prefix "${i.prefix ?? ''}"`}`,
    ...WHEN,
    async run(i, c) {
      const s = makeStore(c.ctx)
      if (typeof i.key === 'string') { const r = s.get(i.key); return r._tag === 'Some' ? JSON.stringify(r.value) : 'No such key.' }
      return JSON.stringify(s.entries(typeof i.prefix === 'string' ? i.prefix : '').slice(0, 200))
    },
  },
  {
    name: 'workflow_store_write',
    description: 'Set or delete a key in the durable key-value store shared by all workflows. Give value (JSON text) to set; omit it with delete:true to remove the key.',
    properties: { key: S('Key, up to 200 characters'), value: S('JSON value as text'), delete: { type: 'boolean', description: 'Remove the key' } },
    required: ['key'],
    surface: 'automation_write',
    gateWhenTainted: true,
    summary: (i) => `${i.delete === true ? 'Delete' : 'Set'} workflow store key ${String(i.key ?? '').slice(0, 60)}`,
    ...WHEN,
    async run(i, c) {
      const s = makeStore(c.ctx), key = String(i.key ?? '')
      if (i.delete === true) return s.delete(key) ? 'Deleted.' : 'No such key.'
      if (i.value === undefined) throw new Error('Give a value, or delete:true.')
      s.set(key, json(i.value))
      return 'Saved.'
    },
  },
]
