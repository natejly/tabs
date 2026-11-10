/** Compact rows the plugin keeps: names, statuses, counts and times. No message text, no tool input or output. */
export type Outcome = 'done' | 'partial' | 'blocked' | 'unverified'
export const FINISHED: readonly string[] = ['done', 'unverified']

/** One working turn (a turn that ran a tool). `tools`: name, ok or error, scrubbed one-line reason. */
export interface TurnRow {
  id: string; botId: string; sessionId: string; turnId: string; startedAt: number; endedAt: number
  outcome: Outcome; reasons: string[]; rounds?: number; toolCalls: number; source: string
  tools: [string, 'ok' | 'error', string?][]
  reprompted?: boolean
}
export interface RunRow { id: string; jobId: string; turnId: string; botId: string; startedAt: number; endedAt?: number; outcome?: string; reasons?: string[]; marked?: boolean; reprompted?: boolean }
export interface MarkRow { id: string; botId: string; turnId: string; createdAt: number }
export interface ApprovalRow { at: number; status: string }

/** A run that counts as finished work: done or unverified, not marked wrong, not nudged. */
export const finishedRun = (r: Pick<RunRow, 'outcome' | 'marked' | 'reprompted'>): boolean => FINISHED.includes(r.outcome ?? '') && !r.marked && !r.reprompted
