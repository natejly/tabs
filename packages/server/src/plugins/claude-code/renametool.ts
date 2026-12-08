import type { Ctx } from '../../ctx.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { liveRec, sdkCwd } from './runner.js'
import { save } from './save.js'
import { sdkSessions } from './sdksessions.js'
import { sessions } from './store.js'

/**
 * `rename_session`: the coding agent renames its OWN session (the title in the tab and the session list). Served by the session's own loopback `boathouse` host (browsermcp.ts), so the
 * session id is fixed when the host starts: no argument can name another session. A session on another server has its host there, so the rename always lands on the owning server.
 */
export const RENAME_TOOL = 'rename_session'
export const RENAME_NAME = `mcp__boathouse__${RENAME_TOOL}`
export const MAX_TITLE = 80
/** The owner's own name stands against the agent for this long (the owner can always rename again). */
export const OWNER_KEEP_MS = 24 * 3600_000

export const renameTool = (): McpTool => ({
  name: RENAME_TOOL,
  description: "Rename this coding session to a short title describing the current task. Use it once the task is clear or when it changes substantially; don't rename on every turn. " +
    `One line, 1 to ${MAX_TITLE} characters, no line breaks (for example "Add greeting helper"). It renames only this session. If the owner named the session in the last 24 hours it is refused: leave their name unless they ask you to change it.`,
  inputSchema: { type: 'object', required: ['title'], additionalProperties: false, properties: { title: { type: 'string', minLength: 1, maxLength: MAX_TITLE, description: 'The new session title' } } },
})

/** The title as typed, or the reason it is refused. */
export function checkTitle(raw: unknown): { title: string } | { error: string } {
  if (typeof raw !== 'string') return { error: 'Give the title as a string.' }
  if (/[\r\n\u2028\u2029]/.test(raw.trim())) return { error: 'The title must be one line: no line breaks.' }
  const title = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (!title) return { error: 'The title is empty.' }
  if (title.length > MAX_TITLE) return { error: `The title is ${title.length} characters; keep it to ${MAX_TITLE} or fewer.` }
  return { title }
}

/** The call as the host receives it; `sid` is the session this host belongs to, never read from the arguments. */
export async function callRename(ctx: Ctx, sid: string, args: Record<string, unknown>, now: number = Date.now()): Promise<McpResult> {
  const rec = liveRec(ctx, sid) ?? sessions(ctx).get(sid)
  if (!rec || rec.discardedAt) return errResult('This session has ended.')
  const v = checkTitle(args.title)
  if ('error' in v) return errResult(`Not renamed: ${v.error}`)
  if (rec.titleBy === 'owner' && now - (rec.titleAt ?? 0) < OWNER_KEEP_MS) {
    void ctx.audit.log('claude_code_session_rename', rec.agentId, { sessionId: rec.id, by: 'agent', decision: 'refused', reason: 'owner named it in the last 24 hours' })
    return errResult(`Not renamed: the owner named this session "${rec.title}" less than 24 hours ago. Keep their name unless they ask you to change it.`)
  }
  if (v.title === rec.title) return { content: [{ type: 'text', text: `The session is already named "${rec.title}".` }] }
  const from = rec.title
  rec.title = v.title
  rec.titleBy = 'agent'
  rec.titleAt = now
  save(ctx, rec, true) // the chat card, the tab and the session list follow
  void ctx.audit.log('claude_code_session_rename', rec.agentId, { sessionId: rec.id, by: 'agent', decision: 'renamed', from: from.slice(0, 200), to: v.title })
  if (rec.sdkSessionId && !rec.forkOnResume && !rec.remote && !rec.profile && (rec.engine ?? 'claude-code') === 'claude-code') await sdkSessions.rename(rec.sdkSessionId, v.title, { dir: sdkCwd(rec) }).catch(() => {}) // Claude Code's own name too (what /resume lists)
  return { content: [{ type: 'text', text: `Renamed this session to "${v.title}".` }] }
}
