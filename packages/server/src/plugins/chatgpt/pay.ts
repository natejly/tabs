import type { BillingSource, PayReason } from '@boathouse/protocol'

export const PLAN_NOTICE = 'Using your API key, ChatGPT plan limit reached'
export const PLAN_STOPPED = 'ChatGPT plan limit reached. Turn on "When my ChatGPT plan runs out, use my API key" in Settings → Models, or sign in again.'
export const PLAN_NO_KEY = (until: number): string => `ChatGPT plan limit reached. Wait until it resets (around ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).`
export const PLAN_SIGNED_OUT = 'Your ChatGPT sign-in expired. Sign in again in Settings → Models, or turn on "When my ChatGPT plan runs out, use my API key".'
export const PLAN_ONLY_STOPPED = '"Never use my API key while signed in" is on, and the plan can no longer serve this message. Turn it off in Settings → Models to use your API key, or sign in again.'
export const SKIPPED: Record<'image' | 'not_on_plan', string> = {
  image: 'Your ChatGPT plan could not take an image in this chat, so it was billed to your OpenAI API key.',
  not_on_plan: 'This model is not on your ChatGPT plan, so it was billed to your OpenAI API key.',
}
export const IMAGE_REJECTED = 'Your ChatGPT plan could not take an image in this chat. Try a smaller or different image.'

/** An owner-readable stop: describeApiError shows `message` with `code`. Raw provider text stays off it. `config` = a missing key or a setting in the way, `auth` = sign in again; `plan_limit` = wait for the reset, so nothing else may use it. */
export class PlanStop extends Error {
  constructor(message = PLAN_STOPPED, readonly code: string = 'plan_limit', readonly resetsAt?: number) { super(message); this.name = 'PlanStop' }
}
/** The plan took the request but refused an image (4xx). The loop treats it like any unreadable image: drop the images and retry. */
export class PlanImageRejected extends PlanStop {
  constructor() { super(IMAGE_REJECTED, 'image_rejected') }
}

export interface PlanSource {
  /** A CLI-managed plan handles attended chat itself. Its credentials never enter the HTTP client. */
  nativeChat?(): Promise<import('../../claude.js').ClaudeClient['stream'] | undefined>
  attendedOnly?(): boolean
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
/** A 429 is the plan limit only when the body says so (a reset time or a usage/quota word); a bare or per-minute 429 is a plain rate limit that withGuards retries. */
export const isPlanLimit = (e: unknown): boolean => /usage.?limit|subscription_sharing_usage_limit/i.test(textOf(e)) || /usage_limit|subscription_sharing|insufficient_quota|quota/i.test((e as { code?: string }).code ?? '') || hasReset(e)
const hasReset = (e: unknown): boolean => ['resetsInSeconds', 'resets_in_seconds', 'resetsAt', 'resets_at'].some((k) => typeof (e as Record<string, unknown>)[k] === 'number')

/** The plan said it is out; skip it until the reset it named (default 5min when the body gave no time, clamped 1min..7d). */
let planOutUntil = 0
export const resetPlanLimit = (): void => { planOutUntil = 0 }
export const planLimitedUntil = (): number => planOutUntil
function resetMs(e: unknown): number {
  const r = e as Record<string, number | undefined>
  const n = (k: string) => (typeof r[k] === 'number' ? r[k]! : undefined)
  const s = n('resetsInSeconds') ?? n('resets_in_seconds')
  const at = n('resetsAt') ?? n('resets_at')
  const ra = n('retryAfter')
  const ms = s !== undefined ? s * 1000 : at !== undefined ? at * 1000 - Date.now() : ra !== undefined ? ra * 1000 : 300_000
  return Math.min(7 * 86400_000, Math.max(60_000, ms))
}
export const isAuthReject = (e: unknown): boolean => statusOf(e) === 401

/** One chat notice per agent per reason, until the app restarts. */
const told = new Set<string>()

/**
 * Bearer for one OpenAI Responses text call.
 * (1) plan token when this model is on the plan (2) API key only if the owner turned the fallback on, after a dead token or a plan limit
 * (3) otherwise stop (4) never picks a local model.
 * Images take the same path as text. `images` (some message has one) only matters when the plan refuses with a 4xx: then the key if allowed, else PlanImageRejected.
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
  const useKey = async (why: 'not_on_plan' | 'no_plan' | 'plan_signed_out'): Promise<{ value: T; billing: 'api_key'; reason: PayReason; notice?: string }> => {
    let reason: PayReason = why
    if (o.plan && why === 'not_on_plan') {
      const t = await o.plan.token(false)
      if (!t.token && !t.failed) reason = 'plan_signed_out'
      else if (o.plan.planOnly()) throw new PlanStop(PLAN_ONLY_STOPPED, t.failed ? 'auth' : 'config')
    }
    const k = key()
    if (!k) throw new PlanStop(o.noKey, 'config')
    const value = await o.run(k, false)
    if (reason === 'not_on_plan') { tell(reason, SKIPPED[reason]); return { value, billing: 'api_key', reason, notice: SKIPPED[reason] } }
    return { value, billing: 'api_key', reason }
  }
  if (!o.plan) return useKey('no_plan')
  if (!(await o.plan.serves(o.modelId))) return useKey('not_on_plan')

  const fallback = async (reason: 'plan_limit' | 'plan_signed_out'): Promise<{ value: T; billing: 'api_key'; reason: PayReason; notice?: string }> => {
    if (!o.plan!.planOnly() && o.plan!.allowFallback() && !key() && reason === 'plan_limit') throw new PlanStop(PLAN_NO_KEY(planOutUntil))
    if (!o.plan!.planOnly() && o.plan!.allowFallback() && key()) {
      const value = await o.run(key()!, false)
      tell(reason, PLAN_NOTICE)
      return { value, billing: 'api_key', reason, notice: PLAN_NOTICE }
    }
    throw new PlanStop(o.plan!.planOnly() ? PLAN_ONLY_STOPPED : reason === 'plan_signed_out' ? PLAN_SIGNED_OUT : PLAN_STOPPED, reason === 'plan_signed_out' ? 'auth' : 'plan_limit')
  }

  // A non-auth, non-limit 4xx on a request with images: the plan refused the picture. Key if allowed, else a readable stop.
  const imageRejected = async (e: unknown): Promise<{ value: T; billing: 'api_key'; reason: PayReason; notice?: string }> => {
    const st = statusOf(e)
    if (!o.images || st === undefined || st < 400 || st >= 500 || isAuthReject(e) || isPlanLimit(e) || st === 429) throw e
    if (!o.plan!.planOnly() && o.plan!.allowFallback() && key()) {
      const value = await o.run(key()!, false)
      tell('image', SKIPPED.image)
      return { value, billing: 'api_key', reason: 'image', notice: SKIPPED.image }
    }
    throw new PlanImageRejected()
  }

  if (Date.now() < planOutUntil) return fallback('plan_limit')
  const first = await o.plan.token(false)
  if (first.failed) return fallback('plan_signed_out')
  if (!first.token) return useKey('plan_signed_out')
  let why: 'plan_limit' | 'plan_signed_out' = 'plan_limit'
  try {
    return { value: await o.run(first.token, true), billing: 'subscription' }
  } catch (e) {
    if (!isAuthReject(e) && !isPlanLimit(e)) return imageRejected(e)
    if (isAuthReject(e)) {
      why = 'plan_signed_out'
      const second = await o.plan.token(true)
      if (!second.failed && second.token) {
        try { return { value: await o.run(second.token, true), billing: 'subscription' } } catch (e2) {
          if (!isAuthReject(e2) && !isPlanLimit(e2)) return imageRejected(e2)
          if (isAuthReject(e2)) await o.plan.needsSignIn()
          else { why = 'plan_limit'; planOutUntil = Date.now() + resetMs(e2) }
        }
      } else await o.plan.needsSignIn()
    }
    if (why === 'plan_limit' && isPlanLimit(e)) planOutUntil = Date.now() + resetMs(e)
    return fallback(why)
  }
}
