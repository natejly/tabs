import type { BillingSource, PayReason } from '@boathouse/protocol'

export const PLAN_NOTICE = 'Using your API key, ChatGPT plan limit reached'
export const PLAN_STOPPED = 'ChatGPT plan limit reached. Turn on "When my ChatGPT plan runs out, use my API key" in Settings → Models, or sign in again.'
export const IMAGE_NEEDS_KEY = 'This request includes an image, so it needs an OpenAI API key. Add one in Settings → Models.'

/** A plan stop is a sentence the owner can read. Raw provider text stays off it. */
export class PlanStop extends Error {
  readonly code = 'plan_limit'
  constructor(message = PLAN_STOPPED) { super(message); this.name = 'PlanStop' }
}

export interface PlanSource {
  serves(modelId: string): Promise<boolean>
  /** `failed` means the plan token is unusable. Do not call again. No token and not failed means never signed in. */
  token(force: boolean): Promise<{ token?: string; failed?: boolean }>
  allowFallback(): boolean
  apiKey(): string | undefined
  needsSignIn(): void | Promise<void>
  note(agentId: string | undefined, text: string): void
}

const statusOf = (e: unknown): number | undefined => (e as { status?: number }).status
const textOf = (e: unknown): string => (e instanceof Error ? e.message : '')
export const isPlanLimit = (e: unknown): boolean => statusOf(e) === 429 || /usage.?limit|subscription_sharing_usage_limit/i.test(textOf(e))
export const isAuthReject = (e: unknown): boolean => statusOf(e) === 401

/**
 * Bearer for one OpenAI Responses text call.
 * (1) plan token when this model is on the plan (2) API key only if the owner turned the fallback on, after a dead token or a plan limit
 * (3) otherwise stop (4) never picks a local model.
 * Images never use the plan token.
 */
export async function payFor<T>(o: {
  modelId: string
  images: boolean
  agentId?: string
  plan?: PlanSource
  /** The OpenAI API key. Used when the plan does not serve this call, and for the fallback. */
  apiKey?: () => string | undefined
  noKey: string
  run(token: string): Promise<T>
}): Promise<{ value: T; billing: Exclude<BillingSource, 'local'>; reason?: PayReason; notice?: string }> {
  const key = () => o.apiKey?.() ?? o.plan?.apiKey()
  const useKey = async (reason: PayReason): Promise<{ value: T; billing: 'api_key'; reason: PayReason }> => {
    const k = key()
    if (!k) throw new Error(o.images ? IMAGE_NEEDS_KEY : o.noKey)
    return { value: await o.run(k), billing: 'api_key', reason }
  }
  if (o.images) return useKey('image')
  if (!o.plan) return useKey('no_plan')
  if (!(await o.plan.serves(o.modelId))) return useKey('not_on_plan')

  const fallback = async (reason: PayReason): Promise<{ value: T; billing: 'api_key'; reason: PayReason; notice?: string }> => {
    if (o.plan!.allowFallback() && key()) {
      const value = await o.run(key()!)
      try { o.plan!.note(o.agentId, PLAN_NOTICE) } catch { /* the call already went out */ }
      return { value, billing: 'api_key', reason, notice: PLAN_NOTICE }
    }
    throw new PlanStop()
  }

  const first = await o.plan.token(false)
  if (first.failed) return fallback('plan_signed_out')
  if (!first.token) return useKey('plan_signed_out')
  try {
    return { value: await o.run(first.token), billing: 'subscription' }
  } catch (e) {
    if (!isAuthReject(e) && !isPlanLimit(e)) throw e
    let reason: PayReason = 'plan_limit'
    if (isAuthReject(e)) {
      reason = 'plan_signed_out'
      const second = await o.plan.token(true)
      if (!second.failed && second.token) {
        try { return { value: await o.run(second.token), billing: 'subscription' } } catch (e2) {
          if (!isAuthReject(e2) && !isPlanLimit(e2)) throw e2
          if (isAuthReject(e2)) await o.plan.needsSignIn()
          else reason = 'plan_limit'
        }
      } else await o.plan.needsSignIn()
    }
    return fallback(reason)
  }
}
