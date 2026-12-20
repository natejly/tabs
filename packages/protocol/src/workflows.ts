// Durable workflows (P82, Labs, off by default). Stores: `workflow_runs`, `workflow_journal`; hub topic `workflows` publishes WorkflowRun.

/** `paused`: the Labs flag is off, or the run's definition is not loaded. Everything else is the run's own state. */
export type WorkflowRunStatus = 'running' | 'waiting' | 'sleeping' | 'paused' | 'done' | 'failed' | 'cancelled' | 'stopped' | 'skipped'
export const WORKFLOW_TERMINAL: WorkflowRunStatus[] = ['done', 'failed', 'cancelled', 'stopped', 'skipped']

/** What a run is waiting on right now (a Needs-you item when `kind` is `ask`). */
export interface WorkflowWait {
  kind: 'ask' | 'wait' | 'sleep' | 'invoke' | 'agent'
  /** The journal name of the step. */
  name: string
  text?: string
  options?: string[]
  /** When a sleep ends, or an ask or wait times out. */
  wakeAt?: number
  childId?: string
  /** The owner's question card in the main Bot's chat. */
  cardId?: string
}

export interface WorkflowRun {
  id: string
  workflow: string
  version: string
  input?: unknown
  status: WorkflowRunStatus
  title?: string
  tags: string[]
  subject?: string
  parentId?: string
  waiting?: WorkflowWait
  startedAt: number
  updatedAt: number
  endedAt?: number
  output?: unknown
  /** The reason a run failed, stopped or was skipped. */
  error?: string
  /** `onEnd` cleanup: attempts made, the next one due, and done once every handler ran. */
  end?: { tries: number; ran: number; nextAt?: number; done?: boolean }
}

export interface WorkflowJournalEntry {
  id: string
  runId: string
  name: string
  kind: 'step' | 'agent' | 'ask' | 'wait' | 'sleep' | 'invoke'
  /** `started` has no result yet (an agent turn in flight, a sleep that has not ended, a child run). */
  state: 'started' | 'ok' | 'error'
  value?: unknown
  error?: string
  at: number
  /** Facts replay needs: the agent thread, the sleep's wake time, the child run. */
  data?: { threadId?: string; wakeAt?: number; childId?: string }
}

export interface WorkflowDefinitionView { name: string; version: string; description?: string; file: string; latest: boolean; loadedAt: number; runs: number }
export interface WorkflowLoadError { file: string; line?: number; message: string; at: number }
export interface WorkflowsView { enabled: boolean; folder: string; definitions: WorkflowDefinitionView[]; errors: WorkflowLoadError[] }
export interface WorkflowRunView extends WorkflowRun { journal: WorkflowJournalEntry[] }
