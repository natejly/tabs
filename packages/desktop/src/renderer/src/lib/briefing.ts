/** Morning-note select: 'off' or a time. Changing the time while on leaves enabled alone; picking a time while off turns it on; 'off' turns it off. */
export const MORNING_OFF = 'off'
export const morningValue = (m: { enabled: boolean; time: string }): string => (m.enabled ? m.time : MORNING_OFF)
export const withMorningChoice = <C extends { morning: { enabled: boolean; time: string } }>(cfg: C, choice: string): C =>
  ({ ...cfg, morning: choice === MORNING_OFF ? { ...cfg.morning, enabled: false } : { ...cfg.morning, enabled: true, time: choice } })
