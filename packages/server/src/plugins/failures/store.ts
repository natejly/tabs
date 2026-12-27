import crypto from 'node:crypto'
import type { Initiator, Task } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import type { Cause, RetryRule } from './classify.js'

export const ID = 'failures'
export const COLL = 'failure_issues'

export type IssueKind = 'turn' | 'task' | 'coding'
/** `retrying`: it is running again (Tabs, the owner or the Bot started it). The last three are final: nothing is retried or announced after them. */
export type IssueStatus = 'open' | 'retrying' | 'resolved' | 'dismissed' | 'cancelled'

/** One thing that failed and is not known to be fixed. Stored, so a restart neither loses it nor announces it twice. */
export interface Issue {
  /** Stable per failing thing (a chat's turn, a job by handle or name), so a repeat counts up instead of opening a second issue. */
  id: string
  agentId: string
  kind: IssueKind
  status: IssueStatus
  /** "Mika's reply", 'Job "build"'. */
  subject: string
  cause: Cause
  label: string
  why: string
  next: string
  retryRule: RetryRule
  navigate?: string
  code?: string
  /** The last report, redacted and cut. Shown to the owner only, never put into a prompt (a job's output is untrusted). */
  message: string
  /** Times it failed, the first one included. */
  failures: number
  /** Times Tabs ran it again by itself. */
  retries: number
  /** Events already counted (a duplicate changes nothing). */
  seen: string[]
  firstAt: number
  lastAt: number
  /** When Tabs runs it again by itself. */
  retryAt?: number
  retryStartedAt?: number
  /** Stop all, a Stop, the switch turned off, or a retry that could not start: Tabs no longer retries this by itself. */
  noAuto?: boolean
  /** When the first card may be posted (a job's Bot gets a few minutes to deal with it first). */
  notifyAt?: number
  notifiedAt?: number
  /** Reminders sent after the first card. */
  followUps: number
  followUpAt?: number
  snoozedUntil?: number
  closedAt?: number
  note?: string
  // turn
  sessionId?: string
  own?: boolean
  source?: Initiator
  /** Model history length when it failed, and whether it ended on the unanswered message: the retry runs only while both still hold. */
  history?: number
  unanswered?: boolean
  messageId?: string
  /** A plugin wrote the message on the owner's behalf: a retry never gives it the rights of typed words. */
  scripted?: boolean
  /**
   * The owner's message in this chat that has no answer yet. It stays when a background turn fails on top of it. `after`: only a message of theirs from this place in the
   * transcript on settles it. No id: the message was picked up after a restart. `at`: the length of the chat's history when it failed; a parallel request is not in that history.
   */
  asked?: { messageId?: string; after: number; at?: number; scripted?: true }
  /** The run started for this issue: the history's length at its start, and whether its reply settles the owner's message as well as the turn it runs again. */
  rerun?: { from: number; covers: boolean }
  /** The Bot has said or done something in the chat since that message, which may or may not have dealt with it. */
  replied?: boolean
  // task / coding
  taskId?: string
  taskTitle?: string
  /** The failed call can be made again by the Bot (Task.retryable). */
  redo?: boolean
  /** Untrusted sources the job's output may carry: a turn about it starts with them. */
  sources?: string[]
  /** Coding session id. */
  ref?: string
  /** The Bot takes part in the coding session, so it can look into it. */
  joined?: boolean
  /** The owner wants phone pushes about failed coding sessions. */
  notes?: boolean
}

export const issues = (ctx: Ctx) => ctx.store<Issue>(COLL)
export const isLive = (i: Pick<Issue, 'status'>): boolean => i.status === 'open' || i.status === 'retrying'
export const liveIssues = (ctx: Ctx): Issue[] => issues(ctx).list().filter(isLive)

const short = (s: string): string => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16)
export const turnId = (agentId: string, sessionId: string): string => `turn:${agentId}:${sessionId}`
export const CODING = 'claude-code:'
/** A job is the same job when it has the same handle (a worker, a coding session), else the same kind, name and folder. */
export const taskId = (t: Pick<Task, 'agentId' | 'handle' | 'kind' | 'title' | 'cwd'>): string => `task:${t.agentId}:${t.handle ?? short(`${t.kind}\0${t.title}\0${t.cwd ?? ''}`)}`
export const cardId = (id: string): string => `failure:${id}`
export const pushId = (id: string): string => `failure_${short(id)}`
