// State-based motion for Bot icons (Pebble and the Boathouse mark). CSS does the animating; this only picks the state.
import { useEffect, type RefObject } from 'react'
import { outputLevel } from './speaker'
import { usePanel } from './talk/panel'
import { prefersReducedMotion, pulseAmount } from './avatarAnim'
export * from './avatarAnim'

/** True while the voice call with this Bot is playing its reply. */
export function useSpeaking(agentId?: string): boolean {
  const p = usePanel()
  return !!agentId && p.active && p.agentId === agentId && p.phase === 'speaking'
}

/** While talking, feed the playback level into `--lvl` on the icon (one rAF loop, only for the speaking icon). Without audio, CSS falls back to a soft rhythmic pulse. */
export function useTalkLevel(ref: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const el = ref.current
    if (!on || !el || prefersReducedMotion()) return
    let raf = 0
    const tick = () => {
      const a = pulseAmount(outputLevel())
      el.style.setProperty('--lvl', a.toFixed(3))
      if (a > 0.02) el.setAttribute('data-lvl', '')
      else el.removeAttribute('data-lvl')
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); el.style.removeProperty('--lvl'); el.removeAttribute('data-lvl') }
  }, [ref, on])
}
