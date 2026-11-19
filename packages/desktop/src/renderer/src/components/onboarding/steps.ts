import { ONBOARDING_STEPS, type OnboardingDetected, type OnboardingStep } from '@boathouse/protocol'

export type Step = OnboardingStep
/** Server detection plus the one thing only the desktop can know: every OS permission already granted (or none askable). */
export type Detected = OnboardingDetected & { permissions: boolean }

const at = (s: Step) => ONBOARDING_STEPS.indexOf(s)

/** Steps to walk, in order. A step is dropped when its thing is already set up; welcome and tour always stay. */
export const wizardSteps = (d: Partial<Detected>): Step[] =>
  ONBOARDING_STEPS.filter((s) =>
    s === 'models' ? !d.models : s === 'apps' ? !d.google : s === 'permissions' ? !d.permissions : s === 'phone' ? !d.phone : s === 'bot' ? !d.bot : true)

/** The step after `cur`, even when `cur` itself is not visible; 'done' past the last one. */
export const nextStep = (cur: Step, visible: readonly Step[]): Step | 'done' => visible.find((s) => at(s) > at(cur)) ?? 'done'

/** The step before `cur`, or null at the start. */
export const prevStep = (cur: Step, visible: readonly Step[]): Step | null => [...visible].reverse().find((s) => at(s) < at(cur)) ?? null

/** Where to reopen: the saved step, or the next visible one when it has since been satisfied. */
export const resumeStep = (saved: Step | undefined, visible: readonly Step[]): Step => {
  const s = saved ?? 'welcome'
  return visible.includes(s) ? s : visible.find((v) => at(v) > at(s)) ?? visible[visible.length - 1] ?? 'welcome'
}
