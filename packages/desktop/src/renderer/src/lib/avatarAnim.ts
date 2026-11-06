// Pure state -> motion mapping for Bot icons; hooks live in avatarMotion.ts.
import type { AgentStatus } from '@boathouse/protocol'

export type AvatarMood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'working' | 'error' | 'celebrating' | 'surprised' | 'sad' | 'sleeping' | 'approval'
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


/** Pointer-driven head orbit (degrees). Drag is a fixed deg/px so a 24px mini isn't twitchier than an 84px Bot. */
export const ORBIT = { maxPitch: 35, maxYaw: 55, lookPitch: 6, lookYaw: 10, degPerPx: 0.6, slop: 4, release: { k: 120, c: 14 }, drag: { k: 900, c: 60 }, nod: 140 } as const
export type Orbit = { pitch: number; yaw: number; vp: number; vy: number }
export type Pose = { pitch: number; yaw: number }
const clamp = (v: number, m: number): number => Math.max(-m, Math.min(m, v))

/** Look-at: nx/ny are the pointer's offset from centre, -1..1. CSS rotateY(+) turns right, rotateX(+) turns up. */
export const orbitLook = (nx: number, ny: number): Pose => ({ yaw: clamp(nx, 1) * ORBIT.lookYaw, pitch: -clamp(ny, 1) * ORBIT.lookPitch })

/** Drag moves the near surface with the pointer: right/up looks right/up. */
export const orbitDrag = (s: Pose, dx: number, dy: number): Pose => ({
  yaw: clamp(s.yaw + dx * ORBIT.degPerPx, ORBIT.maxYaw), pitch: clamp(s.pitch - dy * ORBIT.degPerPx, ORBIT.maxPitch),
})

export const isOrbitDrag = (dx: number, dy: number): boolean => Math.hypot(dx, dy) > ORBIT.slop

/** Implicit Euler spring, unconditionally stable. */
export function orbitStep(s: Orbit, t: Pose, dt: number, k: number, c: number): Orbit {
  const h = Math.min(Math.max(dt, 0), 0.05), d = 1 + c * h + k * h * h
  const vp = (s.vp + k * (t.pitch - s.pitch) * h) / d, vy = (s.vy + k * (t.yaw - s.yaw) * h) / d
  return { pitch: s.pitch + vp * h, yaw: s.yaw + vy * h, vp, vy }
}

export const orbitSettled = (s: Orbit, t: Pose): boolean =>
  Math.abs(t.pitch - s.pitch) < 0.05 && Math.abs(t.yaw - s.yaw) < 0.05 && Math.abs(s.vp) < 0.5 && Math.abs(s.vy) < 0.5

export const orbitEnabled = (reduced: boolean): boolean => !reduced
