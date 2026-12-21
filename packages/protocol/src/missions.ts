// Crew missions (slice 1). Spec: friction/crews-missions-schema-1115.md. Stores: `missions`, `mission_events`; hub topic `missions` publishes MissionView.

export type MissionStatus = 'planning' | 'review_plan' | 'running' | 'needs_you' | 'paused' | 'done' | 'stopped'
export type StepStatus = 'pending' | 'running' | 'waiting_bot' | 'asking' | 'review' | 'done' | 'failed' | 'skipped'
/** A typed value a step hands to the steps after it (P71). */
export type StepReturnType = 'string' | 'number' | 'boolean'
export const MISSION_RETURN_TYPES: StepReturnType[] = ['string', 'number', 'boolean']
/**
 * What a step does with tools (C9): `ask` is the normal approval flow; `read_only` refuses every tool that is not read-only;
 * `auto_accept_edits` waives the card only for file edits inside the step's own workspace; `full_access` runs the step as under Skip permissions
 * (same floors: send, payment, saved secrets). Only the owner sets the last two: a Bot's request waits for an owner card (`modeRequest`).
 */
export type StepMode = 'ask' | 'read_only' | 'auto_accept_edits' | 'full_access'
export const MISSION_STEP_MODES: StepMode[] = ['ask', 'read_only', 'auto_accept_edits', 'full_access']
/** The two modes a Bot may not set for itself. */
export const ELEVATED_STEP_MODES: StepMode[] = ['auto_accept_edits', 'full_access']
export const isElevatedMode = (m: unknown): m is 'auto_accept_edits' | 'full_access' => m === 'auto_accept_edits' || m === 'full_access'
/** Copy for the two elevated modes: one place, so the card, the select and the Skip warning read the same. */
export const STEP_MODE_LABEL: Record<StepMode, string> = { ask: 'Ask', read_only: 'Read only', auto_accept_edits: 'Auto-accept edits', full_access: 'Full access' }
/** The existing Skip permissions warning, reused for Full access. */
export const FULL_ACCESS_WARNING = 'Act on its own is on: do not ask before deleting or changing system settings; only sending as the owner, payments, force pushes/hard resets and saved secrets still need the owner.'
export type StepEffect = 'send' | 'spend' | 'delete'

export interface MissionStep {
  id: string
  /** At most 80 characters. */
  title: string
  /** What to do, self-contained, at most 2000 characters. */
  brief: string
  /** Must be a crew member. */
  assigneeId: string
  /** Step ids; acyclic. */
  dependsOn: string[]
  /** Expected output, e.g. "shortlist.md with 10 rows". */
  expect: string
  /** Stop for the owner after this step. */
  review: boolean
  /** The lead's hint; any non-empty list makes review default to true. */
  effects: StepEffect[]
  /** Names and types the step must return with mission_step_done; empty or absent for free text only. */
  returns?: { name: string; type: StepReturnType }[]
  /** Directory the step works in, told to the Bot in its brief. */
  workspace?: string
  /** Defaults to 'ask'. `auto_accept_edits` and `full_access` are set only by the owner (a route or the plan card), never by a Bot. */
  mode?: StepMode
  /** An elevated mode the lead asked for: it takes effect only when the owner grants it on the plan card (`mode` stays `ask` until then). */
  modeRequest?: 'auto_accept_edits' | 'full_access'
  /** Run the step on this linked computer (id or name from Your computers): its host tools are pinned there. */
  environment?: string
  /** An issue address: its title and body reach the step as untrusted text. */
  issue?: string
  /** Needs no Bot: the step is done when this pull request is merged (polled). */
  waitMerged?: { url: string; /** 'merged' (default) waits for the merge; 'checks' is done once the checks settle (passed or failed), closed fails. */ until?: 'merged' | 'checks' }
  /** With `workspace` a git repository: the step works in its own new worktree off this ref (`worktree` records it once made). */
  baseRef?: string
  worktree?: { repo: string; branch: string; path: string }
  /** Model for this step's thread only, e.g. a cheaper one for a read-only step. */
  model?: string
  /** Minutes a running step may take before it fails. */
  timeoutMin?: number
  /** A multiple-choice question the step's Bot asked the owner. It ends when answered, withdrawn or past `expiresAt`. */
  question?: { text: string; options: string[]; /** Option label to one-line description. */ details?: Record<string, string>; /** Option labels that need a typed reason with the answer. */ reasonFor?: string[]; /** A short tag, e.g. "approval". */ kind?: string; expiresAt: number; cardEntryId?: string; answer?: string; reason?: string; answeredAt?: number; answeredBy?: string; ended?: 'answered' | 'withdrawn' | 'timed_out' }
  status: StepStatus
  /** Botthreads side thread of the assignee. */
  threadId?: string
  sessionId?: string
  /** Runs started; one retry at most before Needs you. */
  attempts: number
  /** From mission_step_done. */
  output?: { summary: string; files: string[]; values?: Record<string, string | number | boolean> }
  error?: string
  startedAt?: number
  endedAt?: number
}

export interface MissionNeed {
  kind: 'plan' | 'review' | 'replan' | 'budget' | 'failed' | 'interrupted' | 'done_check'
  stepId?: string
  /** One plain sentence for the card. */
  text: string
  /** The card in the crew thread. */
  cardEntryId?: string
}

export interface Mission {
  id: string
  crewId: string
  /** At most 60 characters, from the goal. */
  title: string
  /** At most 2000 characters. */
  goal: string
  /** The evidence that ends it, at most 500 characters. */
  doneWhen: string
  /** A crew member; defaults to the crew's lead. */
  leadId: string
  status: MissionStatus
  /** Set iff status is 'needs_you' (or 'review_plan', kind 'plan'). */
  need?: MissionNeed
  /** Defaults 5 / 2 (US dollars of API usage). */
  budget: { totalUsd: number; dailyUsd: number }
  /** The live plan (empty until started). */
  plan: MissionStep[]
  /** The lead's proposal: the first plan or a replan; the owner approves it. */
  draft?: { steps: MissionStep[]; reason: string }
  /** The lead's side thread for drafting, replanning and the done check. */
  leadThreadId: string
  /** `pending`: the lead wake in flight; `byStep`: replans spent per failed step. Both internal bookkeeping. */
  wakes: { lastAt?: number; day: string; replans: number; pending?: 'draft' | 'replan' | 'check'; byStep?: Record<string, number> }
  /** Opt in: a failed mission tries again by itself after 5, 20 and 80 minutes. `tries` resets when a step finishes. */
  autoResume?: { on: boolean; tries: number; nextAt?: number }
  createdAt: number
  startedAt?: number
  endedAt?: number
  forkedFrom?: string
}

export type MissionEventKind =
  | 'created' | 'plan_drafted' | 'started' | 'step_started' | 'step_done' | 'step_failed' | 'step_retry'
  | 'review_asked' | 'review_approved' | 'changes_asked' | 'replan_proposed' | 'replan_approved' | 'replan_rejected'
  | 'paused' | 'resumed' | 'auto_resumed' | 'asked' | 'answered' | 'stopped' | 'budget_hit' | 'asleep' | 'done_asked' | 'done' | 'forked'

/** Timeline row (store `mission_events`). */
export interface MissionEvent {
  id: string
  missionId: string
  at: number
  kind: MissionEventKind
  stepId?: string
  /** A plain sentence; never cookie, secret or payload content. */
  text: string
}

/** What the routes and the hub topic `missions` send. */
export interface MissionView extends Mission {
  /** Summed from the usage of the plan's sessions and the lead thread. */
  spentUsd: number
  spentTodayUsd: number
  /** The last 100, oldest first. */
  events: MissionEvent[]
}

export const MISSION_LIMITS = { title: 60, goal: 2000, doneWhen: 500, stepTitle: 80, brief: 2000, expect: 300, steps: 12, defaultTotalUsd: 5, defaultDailyUsd: 2 } as const
/** Minutes before each automatic resume. */
export const MISSION_RESUME_LADDER_MIN = [5, 20, 80]
export const MISSION_STEP_EFFECTS: StepEffect[] = ['send', 'spend', 'delete']
