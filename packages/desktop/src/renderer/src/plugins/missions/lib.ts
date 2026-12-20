import type { MissionNeed, MissionStatus, MissionStep, MissionView, StepStatus } from '@boathouse/protocol'

export type Tone = 'bad' | 'ok' | 'warn' | 'info' | undefined
export const STATUS: Record<MissionStatus, { label: string; tone: Tone }> = {
  planning: { label: 'Planning', tone: 'info' }, review_plan: { label: 'Plan ready', tone: 'warn' }, running: { label: 'Running', tone: 'info' },
  needs_you: { label: 'Needs you', tone: 'warn' }, paused: { label: 'Paused', tone: undefined }, done: { label: 'Done', tone: 'ok' }, stopped: { label: 'Stopped', tone: undefined },
}
export const STEP: Record<StepStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting', tone: undefined }, running: { label: 'Running', tone: 'info' }, waiting_bot: { label: 'Queued', tone: 'info' }, asking: { label: 'Asking you', tone: 'warn' },
  review: { label: 'Review', tone: 'warn' }, done: { label: 'Done', tone: 'ok' }, failed: { label: 'Failed', tone: 'bad' }, skipped: { label: 'Skipped', tone: undefined },
}
/** The owner's answers to an open need, as the /answer route names them. Same table as the server's card. */
export const NEED_ACTIONS: Record<MissionNeed['kind'], { id: string; label: string; confirm?: boolean; note?: boolean }[]> = {
  plan: [{ id: 'start', label: 'Start mission' }, { id: 'discard', label: 'Discard', confirm: true }],
  review: [{ id: 'approve', label: 'Approve and continue' }, { id: 'changes', label: 'Ask for changes', note: true }],
  replan: [{ id: 'replan_approve', label: 'Approve new plan' }, { id: 'replan_reject', label: 'Keep the old plan' }],
  budget: [{ id: 'raise', label: 'Raise cap' }, { id: 'stop', label: 'Stop', confirm: true }],
  failed: [{ id: 'resume', label: 'Try again' }, { id: 'stop', label: 'Stop', confirm: true }],
  interrupted: [{ id: 'resume', label: 'Run it again' }, { id: 'stop', label: 'Stop', confirm: true }],
  done_check: [{ id: 'done', label: 'Mark done' }, { id: 'not_yet', label: 'Not yet' }],
}
/** Which of pause, resume and stop the server accepts now (pause: running only; resume: paused or a failed, interrupted or budget need; stop: any mission not over). */
export function controls(m: Pick<MissionView, 'status' | 'need'>): { pause: boolean; resume: boolean; stop: boolean } {
  const k = m.need?.kind
  return {
    pause: m.status === 'running',
    resume: m.status === 'paused' || (m.status === 'needs_you' && (k === 'failed' || k === 'interrupted' || k === 'budget')),
    stop: m.status !== 'done' && m.status !== 'stopped',
  }
}
export const usd = (n: number): string => `$${n.toFixed(2)}`
/** "2 of 5 steps done" for the list row. */
export const progress = (m: Pick<MissionView, 'plan'>): string => `${m.plan.filter((s) => s.status === 'done' || s.status === 'skipped').length} of ${m.plan.length} steps done`
/** Newest first by status relevance: open needs, then active, then finished. */
export const sortMissions = (l: MissionView[]): MissionView[] => {
  const rank = (m: MissionView) => (m.status === 'needs_you' || m.status === 'review_plan' ? 0 : m.status === 'done' || m.status === 'stopped' ? 2 : 1)
  return [...l].sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt)
}

/** One line of a step's contract for the plan list: mode, workspace, model, limit, typed returns, what it waits on. */
export function stepFacts(s: MissionStep): string {
  return [
    s.mode === 'read_only' ? 'Read only' : '', s.waitMerged ? (s.waitMerged.until === 'checks' ? 'Waits for checks' : 'Waits for merge') : '',
    s.worktree ? `Own worktree ${s.worktree.branch}` : s.workspace ? `In ${s.workspace}${s.baseRef ? ` (new worktree off ${s.baseRef})` : ''}` : '',
    s.model ? `Model ${s.model}` : '', s.timeoutMin ? `Limit ${s.timeoutMin} min` : '', s.returns?.length ? `Returns ${s.returns.map((r) => `${r.name}:${r.type}`).join(', ')}` : '',
  ].filter(Boolean).join(' · ')
}
