import type { CodeEvent, CodeSession, CodeTask } from '@boathouse/protocol'
import { oneLine, type WorkItem, type WorkKind } from '../../../lib/backgroundWork'
import { t } from '../../../../../shared/i18n'
import { taskLive } from './claude'
import { visible } from './clean'
import { reportedModels, runningAgents, type ToolRow } from './model'
import { subagentModel } from './subagentModel'

/** Claude Code's own task types (local_bash, local_agent, remote_agent, in_process_teammate, local_workflow, monitor_mcp, monitor_ws, ...). Anything else is a background task, not a guess. */
export function workKind(k: Pick<CodeTask, 'kind' | 'workflow' | 'monitor'>): WorkKind {
  if (k.workflow !== undefined || k.kind === 'local_workflow') return 'workflow'
  if (k.monitor || /monitor/i.test(k.kind ?? '')) return 'monitor'
  if (/agent|teammate/i.test(k.kind ?? '')) return 'agent'
  return /bash|shell/i.test(k.kind ?? '') ? 'command' : 'task'
}
const agentName = (r: Pick<ToolRow, 'summary' | 'input'>): string => { const d = (r.input as { description?: unknown } | undefined)?.description; return typeof d === 'string' && d.trim() ? d : r.summary.replace(/^(?:Suba|A)gent /, '') }
const label = (s: string): string => visible(oneLine(s))

/** Calls without an answer yet. Work such a call waits for is part of the turn, whatever the engine says about it; a subagent's own calls outlive the main turn's end. */
function openCalls(events: readonly CodeEvent[]): Set<string> {
  const open = new Map<string, boolean>() // id -> a subagent made it
  for (const e of events) {
    if (e.kind === 'tool_use') open.set(e.id, !!e.parent)
    else if (e.kind === 'tool_result') open.delete(e.toolUseId)
    else if (e.kind === 'result') for (const [id, sub] of open) if (!sub) open.delete(id)
  }
  return new Set(open.keys())
}

/**
 * What a coding session is waiting on, from the tasks the engine reported (the server settles them when the process ends) and, for an agent whose task never came, its launch in the transcript.
 * One thing is one item: an agent's call and its task are the same run, and a workflow stands for the agents its script started. Nothing is invented for an engine that reports no tasks.
 */
export function backgroundItems(s: Pick<CodeSession, 'live' | 'tasks' | 'model' | 'pty' | 'caps'>, events: readonly CodeEvent[]): WorkItem[] {
  if (!s.live) return []
  const all = s.tasks ?? [], byId = new Map(all.map((k) => [k.id, k])), calls = openCalls(events)
  const inFlow = (k: CodeTask): boolean => {
    for (let p = k.parentId ? byId.get(k.parentId) : undefined, n = 0; p && n < 20; p = p.parentId ? byId.get(p.parentId) : undefined, n++) if (workKind(p) === 'workflow' && taskLive(p.status)) return true
    return false
  }
  const live = all.filter((k) => taskLive(k.status) && !k.foreground && !k.ambient && k.kind !== 'todo' && !(k.toolUseId && calls.has(k.toolUseId)) && !inFlow(k)) // 'todo': an entry of the worker's own to-do list
  const reported = reportedModels(events as CodeEvent[]), uses = new Map(events.flatMap((e) => (e.kind === 'tool_use' && (e.name === 'Agent' || e.name === 'Task') ? [[e.id, e] as const] : [])))
  const model = (id: string, input: unknown): string | undefined => {
    const m = subagentModel({ reported: reported.get(id), input: (input as { model?: unknown } | undefined)?.model, inherited: s.model, known: [...reported.values()], catalog: s.caps?.models })
    return m && (m.source === 'inherited' ? t('{model} (inherited)', { model: m.label }) : m.label)
  }
  const items = live.map((k): WorkItem => {
    const kind = workKind(k), use = kind === 'agent' && k.toolUseId ? uses.get(k.toolUseId) : undefined, note = use && model(use.id, use.input)
    return { id: k.id, kind, label: label(kind === 'workflow' ? k.workflow || k.description : k.description) || k.id, ...(k.startedAt !== undefined ? { startedAt: k.startedAt } : {}), ...(note ? { note } : {}), ...(use ? { opens: true, ...(use.parent ? {} : { shows: true }) } : {}) }
  })
  if (s.pty) return items // a live terminal reports a launch but never its end, so its transcript cannot say what still runs
  const told = new Set(all.flatMap((k) => (k.toolUseId ? [k.toolUseId] : [])))
  const unlinked = live.filter((k) => workKind(k) === 'agent' && !k.toolUseId).length // these may be the same agents, so they are not added to
  const only = runningAgents(events as CodeEvent[], false, s.live).filter((r) => r.launched && !told.has(r.id)).slice(unlinked)
  return [...items, ...only.map((r): WorkItem => { const note = model(r.id, r.input); return { id: r.id, kind: 'agent', label: label(agentName(r)), fixed: true, opens: true, shows: true, ...(note ? { note } : {}) } })]
}

/** The Agent call an item came from: what its tab and its card in the transcript are known by. */
export const callOf = (s: Pick<CodeSession, 'tasks'>, id: string): string => s.tasks?.find((k) => k.id === id)?.toolUseId ?? id

/** Bring a running agent's card into view and open it, opening the "N working" group it sits in first. False when the transcript on screen does not hold it. */
export function showAgent(col: HTMLElement | null, id: string, o: { /** A plain click on a card opens the agent's tab (Settings > Chat); the other click then opens it in place. */ toTab: boolean }): boolean {
  if (!col) return false
  const card = () => col.querySelector<HTMLElement>(`[data-agent-id="${CSS.escape(id)}"]`)
  const reveal = (el: HTMLElement) => { el.scrollIntoView({ block: 'center' }); el.querySelector<HTMLElement>(':scope > .tl-agent-head[aria-expanded="false"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: o.toTab })) }
  const here = card()
  if (here) { reveal(here); return true }
  const groups = [...col.querySelectorAll<HTMLElement>('.tl-agentgroup[data-agent-running]')]
  if (!groups.length) return false
  for (const g of groups) g.querySelector<HTMLElement>(':scope > .tl-agent-head[aria-expanded="false"]')?.click()
  requestAnimationFrame(() => { const el = card(); if (el) reveal(el); else groups[0]!.scrollIntoView({ block: 'center' }) })
  return true
}
