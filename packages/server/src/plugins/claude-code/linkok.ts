import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'

// A leaf module: machines.ts reads it, and importing it from automove.ts would pull the whole runner into every plugin that lists machines.
const key = (machineId: string): string => `claude_code.link_ok:${machineId}`
export const linkConfirmed = (ctx: Ctx, machineId: string): boolean => kvGet(ctx.db, key(machineId)) === '1'
export const confirmLink = (ctx: Ctx, machineId: string): void => { if (!linkConfirmed(ctx, machineId)) { kvSet(ctx.db, key(machineId), '1'); ctx.audit.log('peer_autolink_confirmed', undefined, { machineId }) } }
