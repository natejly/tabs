// Durable workflows (P82, Labs, off by default). Stores: `workflow_runs`, `workflow_journal`; hub topic `workflows` publishes WorkflowRun.

/** `paused`: the Labs flag is off, or the run's definition is not loaded. Everything else is the run's own state. */
export type WorkflowRunStatus = 'running' | 'waiting' | 'sleeping' | 'paused' | 'done' | 'failed' | 'cancelled' | 'stopped' | 'skipped'
export const WORKFLOW_TERMINAL: WorkflowRunStatus[] = ['done', 'failed', 'cancelled', 'stopped', 'skipped']

/** What a run is waiting on right now (a Needs-you item when `kind` is `ask`). */
export interface WorkflowWait {
  kind: 'ask' | 'wait' | 'sleep' | 'invoke' | 'agent' | 'queue'
  /** The journal name of the step. */
  name: string
  /** A `wait` on a channel (P83): a channel signal for the run's workflow wakes it. */
  channel?: string
  /** A queued run (P83): the pool it waits for and how many are ahead of it. */
  pool?: string
  ahead?: number
  text?: string
  options?: string[]
  /** When a sleep ends, or an ask or wait times out. */
  wakeAt?: number
  childId?: string
  /** The owner's question card in the main Bot's chat. */
  cardId?: string
}

export type WorkflowTriggerKind = 'every' | 'daily' | 'webhook' | 'issues' | 'pulls'
/** One trigger a definition declares and the owner's switch for it; `path` is the webhook's secret path while on. */
export interface WorkflowTriggerView { workflow: string; kind: WorkflowTriggerKind; on: boolean; detail?: string; path?: string }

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
  /** What started it, when not the owner. `webhook`, `issues` and `pulls` carry outside text: agent steps run with normal approvals. */
  trigger?: WorkflowTriggerKind
  /** Set by whoever started it: a second start with the same key returns this run. */
  key?: string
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
  kind: 'step' | 'agent' | 'ask' | 'wait' | 'sleep' | 'invoke' | 'queue'
  /** `started` has no result yet (an agent turn in flight, a sleep that has not ended, a child run). */
  state: 'started' | 'ok' | 'error'
  value?: unknown
  error?: string
  at: number
  /** Facts replay needs: the agent thread, the sleep's wake time, the child run. */
  data?: { /** The owner's reason typed with an answer (R key). */ reason?: string; threadId?: string; /** The Bot whose thread `threadId` is. */ agentId?: string; wakeAt?: number; childId?: string; /** A pool place (kind `queue`): the pool, its limit, whether the run holds the place now, and whether it held one before a pause (it then goes ahead of the queue). */ pool?: string; limit?: number; held?: boolean; resumed?: boolean; runLevel?: boolean }
}

export interface WorkflowDefinitionView { name: string; version: string; description?: string; file: string; latest: boolean; loadedAt: number; runs: number }
export interface WorkflowLoadError { file: string; line?: number; message: string; at: number }
export interface WorkflowsView { enabled: boolean; folder: string; definitions: WorkflowDefinitionView[]; errors: WorkflowLoadError[]; /** Per workflow: the mode its agent steps run in when the step itself names none (owner-set). */ modes: Record<string, 'auto_accept_edits' | 'full_access'> }
/** A computer whose runs the Workflows page can show: this one, or a linked server. */
export interface WorkflowServer { id: string; label: string; online: boolean; self?: boolean }
/** A run with the computer it lives on (the merged view labels each row). */
export interface WorkflowRunRow extends WorkflowRun { server?: { id: string; label: string } }
export interface WorkflowRunView extends WorkflowRun { journal: WorkflowJournalEntry[] }

/** Where a signal goes (P83): one run's named wait, or whichever run of a workflow waits on a channel. */
export type WorkflowSignalAddress = { runId: string; wait: string } | { workflow: string; channel: string }
export type WorkflowSignalResult = 'delivered' | 'buffered'
/** One row of the durable store shared by every workflow (P83). */
export interface WorkflowStoreRow { key: string; value: unknown; at: number }
/** A signal sent before its wait opened (P83), kept until `expiresAt`. */
export interface WorkflowBufferedSignal { id: string; workflow: string; channel: string; value: unknown; at: number; expiresAt: number }

/** One file of the workflows folder (P84 Definitions editor): what it defines, and the load error it has now. */
export interface WorkflowFileView { file: string; size: number; at: number; defines: { name: string; version: string }[]; error?: WorkflowLoadError }
/** The answer to checking or saving source: `ok`, or the problem by line. A save that is not ok wrote nothing. */
export interface WorkflowFileCheck { ok: boolean; saved?: boolean; name?: string; version?: string; error?: { line?: number; message: string } }
