import { CODE_BYPASS_MODE } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { config, type Rec } from './store.js'

/**
 * Claude Code's bypassPermissions for a session, behind one owner switch (`allowBypass` in the claude_code_config collection).
 * That collection is written only by the owner-only config route: it is never mirrored into settings.plugins, so no generic settings path or Bot tool reaches it.
 * The gate is checked when it is asked for (code start/message, code_control, the owner's control route) and again at every process start (runner.spawn).
 */
export const BYPASS = CODE_BYPASS_MODE
export const BYPASS_SETTING = 'Allow bypass-permissions coding sessions'
export const BYPASS_OFF = `Bypass-permissions mode is off. The owner must turn on "${BYPASS_SETTING}" in the Claude Code app's settings first; a Bot cannot turn it on.`

export const bypassAllowed = (ctx: Ctx): boolean => config(ctx).allowBypass === true

/** Why this session (or the turn asking) may not run in bypass, or undefined when it may. */
export function bypassProblem(ctx: Ctx, s: { engine?: string; remote?: boolean; tainted?: boolean }, turnTainted = false): string | undefined {
  if (!bypassAllowed(ctx)) return BYPASS_OFF
  if ((s.engine ?? 'claude-code') !== 'claude-code') return 'Bypass-permissions mode is Claude Code\'s own; this session runs on another engine.'
  if (s.remote) return 'Bypass-permissions mode runs only for sessions on this computer, not on another paired computer.'
  if (s.tainted || turnTainted) return 'This request or session read untrusted content (web, email, files from outside), so its commands keep asking. Bypass-permissions mode is refused for it.'
  return undefined
}

/** One audit row per mode change on a session: who asked, and the mode it now runs (or will run) in. */
export function auditMode(ctx: Ctx, s: Pick<Rec, 'id' | 'agentId'>, mode: string, by: string, why?: string): void {
  ctx.audit.log('code_permission_mode', s.agentId, { session: s.id, mode, by, ...(why ? { why } : {}) })
}
