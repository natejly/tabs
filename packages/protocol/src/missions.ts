// Crew missions (slice 1). Spec: friction/crews-missions-schema-1115.md. Stores: `missions`, `mission_events`; hub topic `missions` publishes MissionView.

export type MissionStatus = 'planning' | 'review_plan' | 'running' | 'needs_you' | 'paused' | 'done' | 'stopped'
export type StepStatus = 'pending' | 'running' | 'waiting_bot' | 'review' | 'done' | 'failed' | 'skipped'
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
  status: StepStatus
  /** Botthreads side thread of the assignee. */
  threadId?: string
  sessionId?: string
  /** Runs started; one retry at most before Needs you. */
  attempts: number
  /** From mission_step_done. */
  output?: { summary: string; files: string[] }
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
  createdAt: number
  startedAt?: number
  endedAt?: number
  forkedFrom?: string
}

export type MissionEventKind =
  | 'created' | 'plan_drafted' | 'started' | 'step_started' | 'step_done' | 'step_failed' | 'step_retry'
  | 'review_asked' | 'review_approved' | 'changes_asked' | 'replan_proposed' | 'replan_approved' | 'replan_rejected'
  | 'paused' | 'resumed' | 'stopped' | 'budget_hit' | 'asleep' | 'done_asked' | 'done' | 'forked'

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
export const MISSION_STEP_EFFECTS: StepEffect[] = ['send', 'spend', 'delete']
