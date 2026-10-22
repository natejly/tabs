import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

const todo = (): never => {
  throw new Error('not implemented')
}
/** Admission check, then spawn the SDK query (or stay queued with a holdReason). */
export const startSession = async (_ctx: Ctx, _rec: Rec): Promise<void> => todo()
export const steer = async (_ctx: Ctx, _id: string, _text: string, _priority: 'now' | 'next' = 'now'): Promise<void> => todo()
export const interrupt = async (_ctx: Ctx, _id: string): Promise<void> => todo()
export const stop = async (_ctx: Ctx, _id: string): Promise<void> => todo()
export const resume = async (_ctx: Ctx, _id: string, _prompt?: string): Promise<void> => todo()
/** Every 15 s: admit queued sessions FIFO, close idle live ones. */
export const tick = (_ctx: Ctx): void => todo()
/** Boot: live sessions become idle and not live. */
export const recoverSessions = (_ctx: Ctx): void => todo()
