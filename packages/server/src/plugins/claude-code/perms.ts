import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import type { Surface } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import type { Target } from '../../tools/types.js'
import { cap, uid } from '../../util.js'
import { ntfyNotifier } from '../notify/push.js'
import { note, save, setState } from './runner.js'
import type { Rec } from './store.js'

/** SDK tool -> approval surface. Anything unknown (MCP tools) is treated like a shell. */
export function surfaceFor(toolName: string): Surface {
  if (toolName === 'Bash') return 'host_shell'
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName)) return 'host_write'
  if (['Read', 'Glob', 'Grep', 'LS'].includes(toolName)) return 'host_read'
  if (toolName === 'WebFetch' || toolName === 'WebSearch') return 'outbound'
  if (toolName === 'Agent' || toolName === 'Task') return 'subagent'
  return 'host_shell'
}

/** The card lands in the owning Bot's own chat. */
export function targetFor(ctx: Ctx, s: Rec): Target | undefined {
  const agent = ctx.agents.get(s.agentId)
  return agent && { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const excerpt = (v: unknown): string => str(v).slice(0, 200)
export function detailOf(toolName: string, i: Record<string, unknown>): string {
  const p = str(i.file_path) || str(i.notebook_path)
  switch (toolName) {
    case 'Bash': return str(i.command) || JSON.stringify(i)
    case 'Edit': return `${p}\n- ${excerpt(i.old_string)}\n+ ${excerpt(i.new_string)}`
    case 'Write': return `${p}\n+ ${excerpt(i.content)}`
    case 'MultiEdit': return `${p}\n${Array.isArray(i.edits) ? i.edits.length : 0} edits`
    case 'NotebookEdit': return `${p}\n+ ${excerpt(i.new_source)}`
    case 'WebFetch': return str(i.url)
    case 'WebSearch': return str(i.query)
    default: return cap(JSON.stringify(i) ?? '', 4096)
  }
}

/** Pending asks per session, oldest first: two parallel tool prompts must both resolve before the state returns to running. */
const pendingAsks = new WeakMap<Rec, { approvalId: string; title: string }[]>()

/** Builds the SDK `canUseTool` callback for one session, routed through `ctx.approvals.gate`. `rec` is the live shared record. */
export function canUseToolFor(ctx: Ctx, rec: Rec): CanUseTool {
  return async (toolName, input, o) => {
    const t = targetFor(ctx, rec)
    if (!t) return { behavior: 'deny', message: 'The Bot that owns this session no longer exists' }
    const surface = surfaceFor(toolName)
    const label = o.displayName ?? toolName
    const summary = (o.title ?? label).slice(0, 300)
    let asked = false
    let mine: { approvalId: string; title: string } | undefined
    const before = ctx.settings.modeFor(t.agent, surface)
    const scrub = (s: string) => ctx.vault?.scrubAll?.(s) ?? s
    const g = await ctx.approvals.gate({
      t, surface, toolName: `claude_code.${toolName}`, toolUseId: uid(), toolEntryId: uid(), // no tool entry: the approval card is the card
      input, summary: scrub(summary), detail: scrub(detailOf(toolName, input)), title: `Claude Code: ${label}`,
      signal: o.signal, source: rec.source,
      onAsk: (approvalId) => {
        asked = true
        mine = { approvalId, title: `Claude Code: ${label}` }
        pendingAsks.set(rec, [...(pendingAsks.get(rec) ?? []), mine])
        rec.waiting = mine
        note(ctx, rec, `Waiting for approval: ${toolName}`)
        setState(ctx, rec, 'waiting')
        void Promise.resolve(ntfyNotifier.push(ctx, rec.agentId, { title: 'Claude Code needs approval', message: `Claude Code: ${label} needs your approval`, urgent: true, click: `grokbot-clone://inbox/approval:${approvalId}` })).catch(() => {})
      },
    })
    // The gate reports 'approval' for Always too; the Bot's mode flipping to always-allow is how an "Always" click shows.
    const always = g.ok && before !== 'always-allow' && ctx.settings.modeFor(ctx.agents.get(t.agent.id) ?? t.agent, surface) === 'always-allow'
    const left = (pendingAsks.get(rec) ?? []).filter((a) => a !== mine)
    pendingAsks.set(rec, left)
    if (!o.signal.aborted && rec.state === 'waiting') {
      if (left.length) (rec.waiting = left[left.length - 1], save(ctx, rec, true))
      else (delete rec.waiting, setState(ctx, rec, 'running'))
    }
    if (g.ok) {
      if (asked && rec.live) note(ctx, rec, `Approved: ${toolName}${always ? ' (always)' : ''}`)
      return { behavior: 'allow', updatedInput: g.input ?? input }
    }
    note(ctx, rec, `Denied: ${toolName}${g.steered ? ' (owner replied in chat)' : ''}`)
    return { behavior: 'deny', message: g.steered ? 'The owner replied in chat instead; ask again if it still matters' : `The owner declined: ${g.reason}` }
  }
}
