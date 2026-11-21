import { ONBOARDING_STEPS, type OnboardingStep } from '@boathouse/protocol'

export interface Progress {
  done: boolean
  /** Set once the first-run decision was made for this data root; it is never decided again. */
  checked: boolean
  wizardStep: OnboardingStep
  wizardSkipped: OnboardingStep[]
  phoneDone: boolean
  at: number
}
export const isStep = (s: unknown): s is OnboardingStep => typeof s === 'string' && (ONBOARDING_STEPS as readonly string[]).includes(s)

/** What the data root already holds; any one of these means the owner has been here before. */
export interface Existing { messages: boolean; extraBots: boolean; ownerMemory: boolean; settings: boolean; accounts: boolean; phone: boolean }
export const looksExisting = (e: Existing): boolean => Object.values(e).some(Boolean)

/** Stored row (any age) to Progress. Legacy rows have no `checked`, and old step names (models, tour, ...) fall back to Welcome. */
export function parse(row: Record<string, unknown> | undefined): Progress {
  const r = row ?? {}
  return {
    done: r.done === true, checked: r.checked === true, phoneDone: r.phoneDone === true, at: typeof r.at === 'number' ? r.at : 0,
    wizardStep: isStep(r.wizardStep) ? r.wizardStep : 'welcome',
    wizardSkipped: Array.isArray(r.wizardSkipped) ? r.wizardSkipped.filter(isStep) : [],
  }
}

/**
 * The one-time first-run decision. A fresh data root stays un-done (the flow shows); anything else, including a row left by the old wizard, is onboarded.
 * Called when the server boots, before any chat exists, and again lazily so a root that never saw a boot call is still decided once.
 */
export function settle(p: Progress, hadRow: boolean, e: Existing, now: number): Progress {
  if (p.checked) return p
  return { ...p, checked: true, done: p.done || hadRow || looksExisting(e), at: p.at || now }
}
