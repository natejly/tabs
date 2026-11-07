import type { CodeSession, Task, TaskStatus } from '@boathouse/protocol'
import { workerState } from '../../lib/tasks'

/** Labels the Coding tab is allowed to show. Anything else is not confirmed. */
export type CodingStatus = 'Running' | 'Waiting' | 'Stalled' | 'Idle' | 'Done' | 'Failed'

export interface CodingRow {
  id: string
  cli: 'Claude Code' | 'Cursor' | 'Codex'
  title: string
  /** Repo label, or the worktree path when the job is not on the repo checkout. */
  place: string
  /** Null when no supervisor task has confirmed a status yet. */
  status: CodingStatus | null
  activity: string
  commit: string
  at: number
  /** Set for Claude Code. A click opens that session page. */
  sessionId?: string
  open: boolean
  /** Claude Code only: cut by a server restart and not resumed since (idle with no end time), so Resume is still on offer. */
  interrupted?: boolean
}

type Repo = { id: string; label: string; path: string }
type Job = Pick<Task, 'id' | 'agentId' | 'kind' | 'title' | 'status' | 'handle' | 'result' | 'cwd' | 'startedAt' | 'commit'> & Partial<Pick<Task, 'stalledAt' | 'idleAt' | 'waitingAt'>>

const RECENT = 8

/** Supervisor task status. `waiting` is the only session fact used, and only while the job is still running; `worker` is its `workerState`. */
export function confirmedStatus(status: TaskStatus | undefined, sessionState?: string, worker?: string): CodingStatus | null {
  if (!status) return null
  if (status === 'running') return sessionState === 'waiting' || worker === 'needs you' ? 'Waiting' : worker === 'stalled' ? 'Stalled' : worker === 'idle' ? 'Idle' : 'Running'
  if (status === 'done') return 'Done'
  return 'Failed'
}

export function lastCommit(task?: { commit?: string; result?: string }): string {
  if (task?.commit?.trim()) return task.commit.trim()
  const line = task?.result?.match(/^commits:\n([^\n]+)/m)?.[1]?.trim()
  return line && line !== '(none)' ? line : ''
}

/** Last supervisor line. A session step is used only when the supervisor has not written one. */
export function lastActivity(task?: { result?: string }, session?: { step?: string; lastText?: string }): string {
  const raw = task?.result?.trim()
  if (raw) {
    const line = raw.split('\n').map((s) => s.trim()).filter((l) =>
      l && l !== '(empty)' && l !== '(none)' && !l.startsWith('commits:') && !l.startsWith('status:') && !l.startsWith('exitCode:') && !l.startsWith('logTail:') && !/^\[(Background|Cursor|Codex)/.test(l),
    ).at(-1)
    if (line) return line.slice(0, 160)
  }
  return (session?.step || session?.lastText || '').trim().slice(0, 160)
}

const claudeJob = (tasks: Job[], id: string) => tasks.find((t) => t.handle === `claude-code:${id}`)
const isCursor = (t: Job) => t.kind === 'cli' && (t.handle?.startsWith('cursor:') || (!t.handle?.startsWith('claude-code:') && !!t.cwd?.includes('/.cursor/')))

const isCodex = (t: Job) => t.kind === 'cli' && (t.handle?.startsWith('codex:') || (!t.handle?.startsWith('claude-code:') && !!t.cwd?.includes('/.codex/')))

function placeOf(cwd: string | undefined, repo?: Repo, fallback = ''): string {
  if (cwd && (!repo || cwd !== repo.path)) return cwd
  return repo?.label || fallback
}

/** Running and waiting first, then the newest finished. Claude Code rows carry a session id; Cursor rows do not. */
export function codingRows(sessions: CodeSession[], tasks: Job[], repos: Repo[], agentId: string, recent = RECENT): CodingRow[] {
  const repo = (id: string) => repos.find((r) => r.id === id)
  const claude: CodingRow[] = sessions.filter((s) => s.agentId === agentId).map((s) => {
    const job = claudeJob(tasks, s.id)
    const r = repo(s.repoId)
    return {
      id: s.id, cli: 'Claude Code' as const, title: s.title, place: placeOf(s.cwd, r, s.repoId),
      status: confirmedStatus(job?.status, s.state, job && workerState(job)), activity: lastActivity(job, s), commit: lastCommit(job),
      at: Math.max(s.createdAt, s.endedAt ?? 0, ...tasks.filter((t) => t.handle === `claude-code:${s.id}`).map((t) => t.startedAt)), // last activity: each spawn starts a task, each end stamps endedAt; createdAt alone hid a session that ran today
      interrupted: !s.live && s.state === 'idle' && !s.endedAt && !!s.sdkSessionId, sessionId: s.id, open: s.live || s.state === 'queued' || s.state === 'running' || s.state === 'waiting',
    }
  })
  const cursor: CodingRow[] = tasks.filter((t) => t.agentId === agentId && t.status !== 'cancelled' && isCursor(t)).map((t) => ({
    id: t.id, cli: 'Cursor' as const, title: t.title, place: t.cwd || 'Cursor',
    status: confirmedStatus(t.status, undefined, workerState(t)), activity: lastActivity(t), commit: lastCommit(t),
    at: t.startedAt, open: t.status === 'running',
  }))
  const codex: CodingRow[] = tasks.filter((t) => t.agentId === agentId && t.status !== 'cancelled' && isCodex(t)).map((t) => ({
    id: t.id, cli: 'Codex' as const, title: t.title, place: t.cwd || 'Codex',
    status: confirmedStatus(t.status, undefined, workerState(t)), activity: lastActivity(t), commit: lastCommit(t),
    at: t.startedAt, open: t.status === 'running',
  }))
  const byNew = (a: CodingRow, b: CodingRow) => b.at - a.at || (a.id < b.id ? -1 : 1)
  const live = (r: CodingRow) => r.open || r.status === 'Running' || r.status === 'Waiting'
  const rows = [...claude, ...cursor, ...codex]
  return [...rows.filter(live).sort(byNew), ...rows.filter((r) => !live(r)).sort(byNew).slice(0, recent)]
}
