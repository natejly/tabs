import { isTailnetIpv4 } from '@boathouse/protocol'

export type Step = 1 | 2 | 3 | 4 | 5 | 6

/** Step 4 is connect-apps (only with cards). Step 5 is phone access (skipped when already done or the server is on a tailnet address). Step 6 is try-it. */
export const tourSteps = (hasCards: boolean, skipPhone = false): Step[] =>
  [1, 2, 3, ...(hasCards ? [4 as Step] : []), ...(skipPhone ? [] : [5 as Step]), 6]

export const nextStep = (s: Step, hasCards: boolean, skipPhone = false): Step => {
  const v = tourSteps(hasCards, skipPhone)
  const i = v.indexOf(s)
  if (i < 0) return v[0] ?? 1
  return v[Math.min(i + 1, v.length - 1)]!
}

export const prevStep = (s: Step, hasCards: boolean, skipPhone = false): Step => {
  const v = tourSteps(hasCards, skipPhone)
  const i = v.indexOf(s)
  return i <= 0 ? v[0]! : v[i - 1]!
}

/** Skip the phone step when it was already finished, or a bound host is inside 100.64.0.0/10. */
export const skipPhoneStep = (o: { hosts: readonly string[]; done: boolean }): boolean =>
  o.done || o.hosts.some((h) => isTailnetIpv4(h))
