import { ONBOARDING_STEPS, type OnboardingStep } from '@boathouse/protocol'

export type Step = OnboardingStep
export const STEPS = ONBOARDING_STEPS
const at = (s: Step) => STEPS.indexOf(s)
export const stepNumber = (s: Step): number => at(s) + 1
export const stepText = (s: Step): string => `Step ${stepNumber(s)} of ${STEPS.length}`
/** The step after `s`, or 'done' past the last. */
export const nextStep = (s: Step): Step | 'done' => STEPS[at(s) + 1] ?? 'done'
/** Skip marks the step it leaves, once, in step order. */
export const withSkipped = (skipped: readonly Step[], s: Step): Step[] => STEPS.filter((x) => x === s || skipped.includes(x))
