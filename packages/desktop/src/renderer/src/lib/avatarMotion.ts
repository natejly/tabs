// State-based motion for Bot icons (Pebble and the Boathouse mark). CSS does the animating; this only picks the state.
import { useEffect, type RefObject } from 'react'
import { outputLevel } from './speaker'
import { usePanel } from './talk/panel'
import { ORBIT, isOrbitDrag, orbitDrag, orbitEnabled, orbitLook, orbitSettled, orbitStep, prefersReducedMotion, pulseAmount, type Orbit, type Pose } from './avatarAnim'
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

const REST: Pose = { pitch: 0, yaw: 0 }

/** Pointer look-at, drag orbit with spring release, and a click nod, on the stable `el` box; writes `orbit`'s transform. No React state; the rAF loop runs only while the spring is unsettled. */
export function useAvatarOrbit(el: RefObject<HTMLElement | null>, orbit: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const a = el.current, o = orbit.current
    if (!a || !o) return
    let s: Orbit = { pitch: 0, yaw: 0, vp: 0, vy: 0 }
    let target: Pose = REST, raf = 0, last = 0
    let pressed = false, dragging = false, moved = false, id = -1, sx = 0, sy = 0, start: Pose = REST
    const allowed = () => orbitEnabled(prefersReducedMotion())
    const write = () => {
      if (s.pitch === 0 && s.yaw === 0) o.style.removeProperty('transform')
      else o.style.transform = `rotateX(${s.pitch.toFixed(2)}deg) rotateY(${s.yaw.toFixed(2)}deg)`
    }
    const stop = () => { cancelAnimationFrame(raf); raf = 0; a.removeAttribute('data-live') }
    const rest = () => { s = { pitch: 0, yaw: 0, vp: 0, vy: 0 }; target = REST; stop(); write() }
    const tick = (now: number) => {
      raf = 0
      if (document.hidden || a.hasAttribute('data-off') || !allowed()) return rest()
      const spring = pressed ? ORBIT.drag : ORBIT.release
      s = orbitStep(s, target, (now - last) / 1000, spring.k, spring.c)
      last = now
      if (!pressed && orbitSettled(s, target)) { s = { pitch: target.pitch, yaw: target.yaw, vp: 0, vy: 0 }; write(); return stop() }
      write()
      // a held drag with the pose at the target needs no frames until the pointer moves
      if (pressed && orbitSettled(s, target)) return stop()
      raf = requestAnimationFrame(tick)
    }
    const kick = () => {
      if (raf) return
      a.setAttribute('data-live', ''); last = performance.now(); raf = requestAnimationFrame(tick)
    }
    const look = (e: PointerEvent) => {
      const r = a.getBoundingClientRect()
      return orbitLook(((e.clientX - r.left) / r.width - 0.5) * 2, ((e.clientY - r.top) / r.height - 0.5) * 2)
    }
    const inside = (e: PointerEvent) => { const r = a.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom }
    const onEnter = (e: PointerEvent) => { if (pressed || !allowed()) return; target = look(e); kick() }
    const onLeave = () => { if (pressed) return; target = REST; kick() }
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0 || e.ctrlKey || !allowed()) return
      moved = false
      // collapsed tiles are nearly all avatar: leave them to the native reorder drag (checked now, the rail can re-layout). Nothing is pressed, so nothing can stick without capture.
      if (a.closest('.rail-bot[draggable="true"]')) return
      pressed = true; dragging = false; id = e.pointerId; sx = e.clientX; sy = e.clientY; start = { pitch: s.pitch, yaw: s.yaw }
      try { a.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
    }
    const onMove = (e: PointerEvent) => {
      if (!allowed()) return
      if (!pressed) return onEnter(e)
      if (e.pointerId !== id) return
      const dx = e.clientX - sx, dy = e.clientY - sy
      if (!dragging && isOrbitDrag(dx, dy)) { dragging = true; a.setAttribute('data-drag', '') }
      if (dragging) { target = orbitDrag(start, dx, dy); kick() }
    }
    const end = (e: Event) => {
      if (!pressed) return
      pressed = false
      const pe = e as PointerEvent
      moved = dragging; dragging = false; a.removeAttribute('data-drag')
      target = e.type === 'pointerup' && pe.pointerType !== 'touch' && inside(pe) ? look(pe) : REST
      try { a.releasePointerCapture(id) } catch { /* already released */ }
      if (allowed()) kick()
    }
    // swallow the click that ends a drag so the row doesn't select; a real click nods and passes through (keyboard activation targets the row, so no nod)
    const onClick = (e: MouseEvent) => {
      if (moved) { e.stopPropagation(); e.preventDefault() } else if (allowed()) { s = { ...s, vp: s.vp - ORBIT.nod }; kick() }
    }
    // HTML5-draggable sidebar rows would start a native drag and cancel the pointer
    const onMouse = (e: MouseEvent) => { if (e.button === 0 && !e.ctrlKey && allowed() && !a.closest('.rail-bot[draggable="true"]')) e.preventDefault() }
    a.setAttribute('data-orbit', '')
    const on: [string, EventListener][] = [
      ['pointerenter', onEnter as EventListener], ['pointerleave', onLeave], ['pointermove', onMove as EventListener],
      ['pointerdown', onDown as EventListener], ['pointerup', end], ['pointercancel', end], ['lostpointercapture', end],
      ['click', onClick as EventListener], ['mousedown', onMouse as EventListener],
    ]
    for (const [t, f] of on) a.addEventListener(t, f)
    // reduce-motion turning on mid-hover/drag sets pointer-events:none, so no event would ever drop the pose: do it here
    const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
    const onMotion = (e: Event) => { if (allowed()) return; end(e); rest() }
    mq?.addEventListener('change', onMotion)
    return () => {
      for (const [t, f] of on) a.removeEventListener(t, f)
      mq?.removeEventListener('change', onMotion)
      stop(); a.removeAttribute('data-orbit'); a.removeAttribute('data-drag'); o.style.removeProperty('transform')
    }
  }, [el, orbit])
}
