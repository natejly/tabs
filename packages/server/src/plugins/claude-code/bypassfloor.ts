// In bypass mode the SDK never calls canUseTool, so the floors and rule denies are applied by a PreToolUse hook, which still runs there.
import type { HookCallbackMatcher, HookEvent, SyncHookJSONOutput } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { skipFloor, type SkipFloor } from '../../gateapi.js'
import { redactSecrets } from '../../redact.js'
import { subOf } from './plan.js'
import { classify, policyInput, touchesOwnerData, withProfileVars } from './policy.js'
import { ask } from './prompts.js'
import { HALTED } from './runner.js'
import type { Rec } from './store.js'

/** A day-long card must not time the hook out: a hook that times out lets the call run. */
const WAIT_SECONDS = 2_000_000

/** The floor this call hits: what still asks under Skip (sends, payments, vault), plus Tabs's own data and secrets in a web address. */
export function bypassFloorOf(ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>): SkipFloor | undefined {
  const floor = skipFloor(`claude_code.${toolName}`, input, { skip: true })
  if (floor) return floor
  const web = toolName === 'WebFetch' ? input.url : toolName === 'WebSearch' ? input.query : undefined
  // skipFloor drops `secret` under Skip; here the owner token matters, since with it a session could answer its own card.
  return touchesOwnerData(ctx, withProfileVars(ctx, rec, input), rec.privateHome, rec.cwd) || (typeof web === 'string' && redactSecrets(web) !== web) ? 'vault' : undefined
}

/** The hook's answer: undefined = no decision, so bypass runs the call unasked. */
export async function bypassDecision(ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>, signal: AbortSignal, o: { toolUseId?: string; agentId?: string } = {}): Promise<SyncHookJSONOutput | undefined> {
  const answer = (permissionDecision: 'allow' | 'deny', permissionDecisionReason: string, updatedInput?: Record<string, unknown>): SyncHookJSONOutput =>
    ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason, ...(updatedInput ? { updatedInput } : {}) } })
  try {
    if (ctx.settings.get().halted) return answer('deny', HALTED)
    const rule = classify(policyInput(ctx, rec, toolName, input))
    if (rule.r === 'deny') return answer('deny', `Tabs blocked this: ${rule.why}`)
    const floor = bypassFloorOf(ctx, rec, toolName, input)
    if (!floor) return undefined
    const sub = o.toolUseId ? subOf(rec, o.toolUseId, o.agentId) : undefined
    const v = await ask(ctx, rec, toolName, input, signal, { floor, ...(o.toolUseId ? { toolUseId: o.toolUseId } : {}), ...(sub ? { sub } : {}) })
    return v.behavior === 'allow' ? answer('allow', 'Approved in Tabs', v.updatedInput === input ? undefined : v.updatedInput) : answer('deny', v.message)
  } catch {
    return answer('deny', 'Tabs could not check this call, so it did not run.') // a thrown hook would let it through
  }
}

export function bypassHooks(ctx: Ctx, rec: Rec): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  return { PreToolUse: [{ timeout: WAIT_SECONDS, hooks: [async (h, _id, { signal }) => {
    // The session may have left bypass live: then canUseTool decides again.
    if (h.hook_event_name !== 'PreToolUse' || !(rec.bypassPermissions || h.permission_mode === 'bypassPermissions')) return {}
    return (await bypassDecision(ctx, rec, h.tool_name, (h.tool_input && typeof h.tool_input === 'object' ? h.tool_input : {}) as Record<string, unknown>, signal, { toolUseId: h.tool_use_id, ...(h.agent_id ? { agentId: h.agent_id } : {}) })) ?? {}
  }] }] }
}
