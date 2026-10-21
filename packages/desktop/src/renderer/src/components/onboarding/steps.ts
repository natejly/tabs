export type Step = 1 | 2 | 3 | 4 | 5
/** Step 4 (connect apps) is skipped when the catalog offers no cards. */
export const nextStep = (s: Step, hasCards: boolean): Step => (s === 5 ? 5 : ((s === 3 && !hasCards ? 5 : s + 1) as Step))
export const prevStep = (s: Step, hasCards: boolean): Step => (s === 1 ? 1 : ((s === 5 && !hasCards ? 3 : s - 1) as Step))
