import type { WidgetType } from '../types.js'
import { MAX_TASK_CHARS, stopRun, type RunStep, type RunView } from './runs.js'

const STATUSES = new Set(['running', 'done', 'asked', 'stopped', 'denied', 'blocked', 'off', 'limit', 'timeout', 'stuck', 'error'])
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function parse(v: unknown): RunView {
  const d = v as Partial<RunView> | null
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || typeof d.agentId !== 'string' || !STATUSES.has(String(d.status))) throw new Error('Invalid screen agent card')
  const steps: RunStep[] = (Array.isArray(d.steps) ? d.steps : []).slice(-40).map((s) => ({
    id: num(s?.id), label: text(s?.label, 160), status: s?.status === 'done' || s?.status === 'failed' ? s.status : 'running', ...(typeof s?.note === 'string' ? { note: s.note.slice(0, 200) } : {}),
  }))
  return {
    id: d.id.slice(0, 80), agentId: d.agentId.slice(0, 80), bot: text(d.bot, 100), task: text(d.task, MAX_TASK_CHARS), by: d.by === 'bot' ? 'bot' : 'owner', status: d.status as RunView['status'],
    ...(typeof d.summary === 'string' ? { summary: d.summary.slice(0, 600) } : {}), ...(typeof d.said === 'string' ? { said: d.said.slice(0, 600) } : {}),
    calls: num(d.calls), maxCalls: num(d.maxCalls), actions: num(d.actions), steps, startedAt: num(d.startedAt), ...(typeof d.endedAt === 'number' ? { endedAt: d.endedAt } : {}),
  }
}

export const screenAgentWidgets: Record<string, WidgetType> = {
  'screenagent.run': {
    parse,
    actions: {
      // The run writes its own final state when it stops; a card whose run is gone (a restart) just closes.
      stop: { run: async (ctx, w) => (stopRun(ctx, (w.body.data as RunView).id) ? {} : { state: 'done', note: 'Stopped' }) },
    },
  },
}
