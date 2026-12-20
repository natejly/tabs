import type { PlanWindow, UsageLimitAccount, UsageLimitsResponse } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { claudeStatus } from '../claude-plan/status.js'
import { codexStatus } from '../codex-cli/status.js'
import { cursorStatus } from '../cursor-cli/status.js'
import { grokStatus } from '../grok-cli/status.js'

/**
 * Pools the accounts every source reports into one list: the same account (provider + account id) is counted once, and where two sources
 * report the same window the fresher reading wins. An account with no windows is dropped.
 */
export function pool(list: UsageLimitAccount[]): UsageLimitAccount[] {
  const by = new Map<string, UsageLimitAccount>()
  for (const a of [...list].sort((x, y) => y.checkedAt - x.checkedAt)) { // freshest first
    const key = `${a.provider}:${(a.account ?? '').toLowerCase()}`
    const have = by.get(key)
    if (!have) { by.set(key, { ...a, windows: [...a.windows] }); continue }
    for (const w of a.windows) if (!have.windows.some((x) => x.kind === w.kind)) have.windows.push(w)
    if (!have.plan && a.plan) have.plan = a.plan
  }
  return [...by.values()].filter((a) => a.windows.length > 0)
}

const live = (w: PlanWindow, now: number): boolean => !w.resetsAt || w.resetsAt > now // a window past its reset has started over: its old number is wrong
const safe = async <T>(f: () => Promise<T>): Promise<T | undefined> => { try { return await f() } catch { return undefined } }

/** Subscription limits of every signed-in coding CLI and the Claude plan, pooled. Reads cached status only (no model call, nothing spent). */
export async function limitsReport(ctx: Ctx, fresh = false): Promise<UsageLimitsResponse> {
  const now = Date.now()
  const [cl, cx, cu, gr] = await Promise.all([
    safe(() => claudeStatus(ctx)), safe(() => codexStatus(ctx, fresh)), safe(() => cursorStatus(ctx, fresh)), safe(() => grokStatus(ctx, fresh)),
  ])
  const list: UsageLimitAccount[] = []
  if (cl?.state === 'signed_in' && cl.windows?.length) list.push({ provider: 'claude', ...(cl.plan ? { plan: cl.plan } : {}), windows: cl.windows.filter((w) => w.percent !== undefined).map(({ kind, label, percent, resetsAt }) => ({ kind, label, percent, resetsAt })).filter((w) => live(w, now)), checkedAt: now })
  if (cx?.state === 'ready' && cx.windows?.length) list.push({ provider: 'codex', ...(cx.plan ? { plan: cx.plan } : {}), windows: cx.windows.filter((w) => live(w, now)), checkedAt: now })
  if (cu?.state === 'ready' && cu.windows?.length) list.push({ provider: 'cursor', ...(cu.account ? { account: cu.account } : {}), windows: cu.windows.filter((w) => live(w, now)), checkedAt: now, unverified: true })
  if (gr?.state === 'ready' && gr.windows?.length) list.push({ provider: 'grok', ...(gr.account ? { account: gr.account } : {}), windows: gr.windows.filter((w) => live(w, now)), checkedAt: now, unverified: true })
  return { accounts: pool(list) }
}
