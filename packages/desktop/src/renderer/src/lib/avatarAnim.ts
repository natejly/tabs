// Pure state -> motion mapping for Bot icons; hooks live in avatarMotion.ts.
import type { AgentStatus } from '@boathouse/protocol'

export type AvatarMood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'working' | 'error' | 'celebrating' | 'surprised' | 'sad' | 'sleeping' | 'approval' | 'watching'
export type AvatarAnim = 'blink' | 'bob' | 'row' | 'hop' | 'talk' | 'none'

/** idle blinks, thinking bobs, working rows (the rower's stroke), waiting hops, speaking pulses; reduced motion stills it all. */
export function avatarAnim(status: AgentStatus, o: { talking?: boolean; reduced?: boolean } = {}): AvatarAnim {
  if (o.reduced) return 'none'
  if (o.talking) return 'talk'
  return status === 'idle' ? 'blink' : status === 'thinking' ? 'bob' : status === 'working' ? 'row' : 'hop'
}

/** Per-icon blink cadence: a 3–6s period with a random phase so a list of icons never blinks in unison. */
export function blinkTiming(r1 = Math.random(), r2 = Math.random()): { period: string; delay: string } {
  const p = 3 + 3 * r1
  return { period: `${p.toFixed(2)}s`, delay: `${(-r2 * p).toFixed(2)}s` }
}

/** Per-icon idle glance cadence: a 6–14s period with a random phase. */
export function glanceTiming(r1 = Math.random(), r2 = Math.random()): { period: string; delay: string } {
  const p = 6 + 8 * r1
  return { period: `${p.toFixed(2)}s`, delay: `${(-r2 * p).toFixed(2)}s` }
}

export const prefersReducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Scale curve from playback RMS to the pulse amount (0..1). */
export const pulseAmount = (rms: number): number => Math.min(1, Math.max(0, rms * 6))
