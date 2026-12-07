import type { Ctx } from '../../ctx.js'
import { alwaysHuman } from '../../gateapi.js'
import { getSites } from '../web/gate.js'
import { dangerous, surfaceFor } from './perms.js'
import { classify, outbound, policyInput, webLeak } from './policy.js'
import { skipOn } from './startmode.js'
import type { Rec } from './store.js'

const PATHY = /^(\/|~|\$HOME)|\/\.(ssh|aws|cursor|codex|claude|boathouse)/
/** Path-like strings in a tool input, one level into plain objects and arrays. */
function pathStrings(input: Record<string, unknown>): string[] {
  const out: string[] = []
  const add = (v: unknown) => { if (typeof v === 'string' && PATHY.test(v)) out.push(v) }
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  for (const v of Object.values(input)) {
    if (Array.isArray(v)) v.forEach(add)
    else if (plain(v)) Object.values(v).forEach(add)
    else add(v)
  }
  return out
}

/**
 * Review and Act let calls run without a card, but some calls always need the owner (the same floors the approval gate keeps). When an agent ran one of those
 * without asking, return why in plain words; undefined = the policy would have let it run unasked anyway. Fails closed: if the check itself breaks, say so.
 */
export function needsHuman(ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>): string | undefined {
  try {
    if (toolName.startsWith('mcp__')) {
      if (rec.engine !== 'cursor-cli' || !toolName.startsWith('mcp__cursor__')) return 'it is a tool Tabs does not know'
      // Cursor's own tools (the parser names unmapped kinds mcp__cursor__*): judge any path in the input as a Read, then fall through
      for (const p of pathStrings(input)) {
        const r = classify(policyInput(ctx, rec, 'Read', { file_path: p }))
        if (r.r === 'deny') return `a rule blocks it (${r.why})`
        if (r.r === 'ask') return `a rule asks for it (${r.why})`
      }
    }
    if (!skipOn(ctx, rec) && dangerous(toolName, input)) return 'it is a force push or hard reset, which needs your approval' // Skip approves those
    const pi = policyInput(ctx, rec, toolName, input)
    const rule = classify(pi)
    if (rule.r === 'deny') return `a rule blocks it (${rule.why})`
    if (alwaysHuman(surfaceFor(toolName) === 'outbound' ? 'outbound' : 'box_shell', `claude_code.${toolName}`, input)) return 'it sends, pays or deletes, which always needs your approval'
    if (rec.tainted && (toolName === 'Bash' || outbound(pi) || webLeak(pi, getSites(ctx)))) return 'this session read outside content, so shell and web calls need your approval'
    if (rule.r === 'ask') return `a rule asks for it (${rule.why})`
    return undefined
  } catch {
    return 'its safety rules could not be checked'
  }
}
