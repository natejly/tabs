import type { CodeMergeJob } from '@grokbot/protocol'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'

const todo = (): never => {
  throw new Error('not implemented')
}
export const enqueue = (_ctx: Ctx, _sessionId: string, _mode: CodeMergeJob['mode']): CodeMergeJob => todo()
export const push = async (_ctx: Ctx, _jobId: string): Promise<void> => todo()
export const recoverMerges = async (_ctx: Ctx): Promise<void> => {}
export function mergeRoutes(_app: Hono, _ctx: Ctx): void {}
