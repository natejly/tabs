export interface OverlayGate { active: boolean; closed: boolean }

/** A new session shows the panel. Ending or the close button hides it. The next session shows it again. */
export function gateAfter(g: OverlayGate, ev: 'start' | 'end' | 'close'): OverlayGate {
  if (ev === 'start') return { active: true, closed: false }
  if (ev === 'end') return { active: false, closed: false }
  return { active: false, closed: true }
}

export function voiceOverlayVisible(g: OverlayGate): boolean {
  return g.active && !g.closed
}
