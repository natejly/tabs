import type { BillingSource, PayReason } from '@boathouse/protocol'

export const PLAN_NOTICE = 'Using your API key, ChatGPT plan limit reached'
export const PLAN_STOPPED = 'ChatGPT plan limit reached. Turn on "When my ChatGPT plan runs out, use my API key" in Settings → Models, or sign in again.'
export const PLAN_NO_KEY = (until: number): string => `ChatGPT plan limit reached. Add an OpenAI API key in Settings → Models to keep going, or wait until it resets (around ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).`
export const PLAN_SIGNED_OUT = 'Your ChatGPT sign-in expired. Sign in again in Settings → Models, or turn on "When my ChatGPT plan runs out, use my API key".'
export const PLAN_ONLY_STOPPED = '"Never use my API key while signed in" is on, and the plan can no longer serve this message. Turn it off in Settings → Models to use your API key, or sign in again.'
export const SKIPPED: Record<'image' | 'not_on_plan', string> = {
  image: 'This message has an image, so it was billed to your OpenAI API key.',
  not_on_plan: 'This model is not on your ChatGPT plan, so it was billed to your OpenAI API key.',
}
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
  /** "ChatGPT plan only": never fall back to or pick the API key while signed in. */
  planOnly(): boolean
  apiKey(): string | undefined
  needsSignIn(): void | Promise<void>
  note(agentId: string | undefined, text: string): void
}

const statusOf = (e: unknown): number | undefined => (e as { status?: number }).status
const textOf = (e: unknown): string => (e instanceof Error ? e.message : '')
export const isPlanLimit = (e: unknown): boolean => statusOf(e) === 429 || /usage.?limit|subscription_sharing_usage_limit/i.test(textOf(e)) || /usage_limit|subscription_sharing|insufficient_quota|rate_limit_exceeded|quota/i.test((e as { code?: string }).code ?? '')

/** The plan said it is out; skip it until the reset it named (default 1h, clamped 1min..7d). */
let planOutUntil = 0
export const resetPlanLimit = (): void => { planOutUntil = 0 }
export const planLimitedUntil = (): number => planOutUntil
function resetMs(e: unknown): number {
  const r = e as Record<string, number | undefined>
  const n = (k: string) => (typeof r[k] === 'number' ? r[k]! : undefined)
  const s = n('resetsInSeconds') ?? n('resets_in_seconds')
  const at = n('resetsAt') ?? n('resets_at')
  const ra = n('retryAfter')
  const ms = s !== undefined ? s * 1000 : at !== undefined ? at * 1000 - Date.now() : ra !== undefined ? ra * 1000 : 3600_000
  return Math.min(7 * 86400_000, Math.max(60_000, ms))
}
export const isAuthReject = (e: unknown): boolean => statusOf(e) === 401

/** One chat notice per agent per reason, until the app restarts. */
const told = new Set<string>()

/**
 * Bearer for one OpenAI Responses text call.
 * (1) plan token when this model is on the plan (2) API key only if the owner turned the fallback on, after a dead token or a plan limit
 * (3) otherwise stop (4) never picks a local model.
 * Images never use the plan token: `images` means the NEWEST turn has one. `run(token, viaPlan)` lets the caller strip older images when the plan pays.
 */
export async function payFor<T>(o: {
  modelId: string
  images: boolean
  agentId?: string
  plan?: PlanSource
  /** The OpenAI API key. Used when the plan does not serve this call, and for the fallback. */
  apiKey?: () => string | undefined
  noKey: string
  run(token: string, viaPlan: boolean): Promise<T>
}): Promise<{ value: T; billing: Exclude<BillingSource, 'local'>; reason?: PayReason; notice?: string }> {
  const key = () => o.apiKey?.() ?? o.plan?.apiKey()
  const tell = (reason: PayReason, text: string) => {
    const k = `${o.agentId ?? ''}:${reason}`
    if (told.has(k)) return
    told.add(k)
    try { o.plan!.note(o.agentId, text) } catch { /* the call already went out */ }
  }
  const useKey = async (why: 'image' | 'not_on_plan' | 'no_plan' | 'plan_signed_out'): Promise<{ value: T; billing: 'api_key'; reason: PayReason; notice?: string }> => {
    let reason: PayReason = why
    if (o.plan && (why === 'image' || why === 'not_on_plan')) {
      const t = await o.plan.token(false)
      if (!t.token && !t.failed) reason = 'plan_signed_out'
      else if (o.plan.planOnly()) throw new PlanStop(PLAN_ONLY_STOPPED)
    }
    const k = key()
    if (!k) throw new Error(o.images ? IMAGE_NEEDS_KEY : o.noKey)
    const value = await o.run(k, false)
    if (reason === 'image' || reason === 'not_on_plan') { tell(reason, SKIPPED[reason]); return { value, billing: 'api_key', reason, notice: SKIPPED[reason] } }
    return { value, billing: 'api_key', reason }
  }
  if (o.images) return useKey('image')
  if (!o.plan) return useKey('no_plan')
  if (!(await o.plan.serves(o.modelId))) return useKey('not_on_plan')

  const fallback = async (reason: 'plan_limit' | 'plan_signed_out'): Promise<{ value: T; billing: 'api_key'; reason: PayReason; notice?: string }> => {
    if (!o.plan!.planOnly() && o.plan!.allowFallback() && !key() && reason === 'plan_limit') throw new PlanStop(PLAN_NO_KEY(planOutUntil))
    if (!o.plan!.planOnly() && o.plan!.allowFallback() && key()) {
      const value = await o.run(key()!, false)
      tell(reason, PLAN_NOTICE)
      return { value, billing: 'api_key', reason, notice: PLAN_NOTICE }
    }
    throw new PlanStop(o.plan!.planOnly() ? PLAN_ONLY_STOPPED : reason === 'plan_signed_out' ? PLAN_SIGNED_OUT : PLAN_STOPPED)
  }

  if (Date.now() < planOutUntil) return fallback('plan_limit')
  const first = await o.plan.token(false)
  if (first.failed) return fallback('plan_signed_out')
  if (!first.token) return useKey('plan_signed_out')
  let why: 'plan_limit' | 'plan_signed_out' = 'plan_limit'
  try {
    return { value: await o.run(first.token, true), billing: 'subscription' }
  } catch (e) {
    if (!isAuthReject(e) && !isPlanLimit(e)) throw e
    if (isAuthReject(e)) {
      why = 'plan_signed_out'
      const second = await o.plan.token(true)
      if (!second.failed && second.token) {
        try { return { value: await o.run(second.token, true), billing: 'subscription' } } catch (e2) {
          if (!isAuthReject(e2) && !isPlanLimit(e2)) throw e2
          if (isAuthReject(e2)) await o.plan.needsSignIn()
          else { why = 'plan_limit'; planOutUntil = Date.now() + resetMs(e2) }
        }
      } else await o.plan.needsSignIn()
    }
    if (why === 'plan_limit' && isPlanLimit(e)) planOutUntil = Date.now() + resetMs(e)
    return fallback(why)
  }
}
