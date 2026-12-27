import { ONBOARDING_STEPS, type OnboardingStep } from '@boathouse/protocol'

/** A saved place on the setup page: `welcome` is the top, `model` the Agents section, the rest a section's id. */
export type Step = OnboardingStep
export const isStep = (s: unknown): s is Step => (ONBOARDING_STEPS as readonly unknown[]).includes(s)
