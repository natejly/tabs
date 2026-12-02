// One shared rAF loop for every Crewmate. Instances register their SVG once and the loop writes d/transform/opacity attributes directly: no React state per frame.
// Cost controls: per-instance fps by size/mood (geometry.targetFps), offscreen instances skip (IntersectionObserver), everything pauses when the document is hidden
// or the window has been blurred for 10s, and pointer-rect reads are batched before any writes so a frame forces at most one layout.
import { MOODS, createSim, gazeFrom, gazeWeight, step, targetFps, type Mood, type Shape, type Sim } from './geometry'

export interface Cfg { shape: Shape; mood: Mood; size: number; track: boolean; talk: boolean; outline: boolean; photo: boolean; nudge: boolean; dots?: boolean }
interface Inst {
  sim: Sim; svg: SVGSVGElement; cfg: () => Cfg
  g: SVGGElement; body: SVGPathElement; tint: SVGPathElement; eyes: SVGGElement; eyeL: SVGPathElement; eyeR: SVGPathElement; ex: SVGGElement; clip: SVGPathElement | null
  dots: SVGCircleElement[]; sparks: SVGCircleElement[]; zs: SVGTextElement[]
  visible: boolean; last: number; next: number; rect: DOMRect | null; rectT: number; outline: boolean; tintOn: boolean; exOn: boolean
}

const insts = new Set<Inst>()
const byEl = new Map<Element, Inst>()
let raf = 0, hidden = typeof document !== 'undefined' && document.hidden, blurPaused = false, blurTimer = 0
let px = 0, py = 0, pt = 0 // pointer, seconds on the performance clock
let reduced = false

const q = <T extends Element>(svg: Element, k: string) => svg.querySelector(`[data-c="${k}"]`) as T
const qa = <T extends Element>(svg: Element, k: string, n: number) => Array.from({ length: n }, (_, i) => q<T>(svg, k + i))
const set = (el: Element, k: string, v: string | number) => el.setAttribute(k, String(v))

let io: IntersectionObserver | null | undefined
const observer = () => io === undefined ? (io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => {
  for (const e of es) { const i = byEl.get(e.target); if (i) { i.visible = e.isIntersecting; if (i.visible) { i.last = performance.now(); kick() } } }
}) : null) : io

function kick() { if (!raf && !hidden && !blurPaused && insts.size) raf = requestAnimationFrame(tick) }

function tick(now: number) {
  raf = 0
  if (hidden || blurPaused || !insts.size) return
  const ps = now / 1000
  const pAge = ps - pt, pointerLive = pt > 0 && pAge < 2.4
  // phase 1: reads
  if (pointerLive) for (const i of insts) {
    if (!i.visible || now < i.next) continue
    const c = i.cfg()
    if (c.track && MOODS[c.mood].trk > 0 && (!i.rect || now - i.rectT > 250)) { i.rect = i.svg.getBoundingClientRect(); i.rectT = now }
  }
  // phase 2: step and write
  for (const i of insts) {
    if (!i.visible || now < i.next) continue
    const c = i.cfg()
    let gx = 0, gy = 0, gw = 0
    if (pointerLive && c.track && i.rect) {
      gw = gazeWeight(pAge)
      if (gw > 0) { const r = i.rect, g = gazeFrom(px - (r.left + r.width / 2), py - (r.top + r.height / 2), r.width); gx = g.x; gy = g.y }
    }
    const dt = Math.min(0.1, Math.max(0, (now - i.last) / 1000))
    i.last = now
    if (i.outline !== c.outline) { i.outline = c.outline; i.sim.bodyStale = true }
    const f = step(i.sim, { shape: c.shape, mood: c.mood, size: c.size, reduced, talk: c.talk, nudge: c.nudge, dots: c.dots, outline: c.outline && !c.photo, gx, gy, gw }, dt)
    i.next = now + 1000 / targetFps(c.size, c.mood, gw > 0 && c.track) - 5
    set(i.g, 'transform', f.tf)
    if (f.bodyChanged) {
      set(i.body, 'd', f.bodyD)
      if (i.clip) set(i.clip, 'd', f.bodyD)
      if (i.tintOn) set(i.tint, 'd', f.bodyD)
    }
    if (f.eyesChanged && !c.photo) { set(i.eyeL, 'd', f.eyeL); set(i.eyeR, 'd', f.eyeR) }
    const tOn = f.tintOp > 0.002
    if (tOn || i.tintOn) { if (tOn && !i.tintOn) set(i.tint, 'd', f.bodyD); set(i.tint, 'opacity', f.tintOp); i.tintOn = tOn }
    const eOn = f.exO > 0.002
    if (eOn || i.exOn) { set(i.ex, 'transform', f.exTf); set(i.ex, 'opacity', f.exO); i.exOn = eOn }
    if (f.fxChanged) {
      for (let k = 0; k < 3; k++) { const d = i.dots[k]; set(d, 'cx', f.dots[k * 4]); set(d, 'cy', f.dots[k * 4 + 1]); set(d, 'r', f.dots[k * 4 + 2]); set(d, 'opacity', f.dots[k * 4 + 3]) }
      for (let k = 0; k < 2; k++) { const z = i.zs[k], b = k * 5; set(z, 'x', f.zs[b]); set(z, 'y', f.zs[b + 1]); set(z, 'transform', `rotate(-12 ${f.zs[b]} ${f.zs[b + 1]})`); set(z, 'font-size', f.zs[b + 2]); set(z, 'opacity', f.zs[b + 3]) }
      for (let k = 0; k < 6; k++) { const s = i.sparks[k], b = k * 4; set(s, 'cx', f.sparks[b]); set(s, 'cy', f.sparks[b + 1]); set(s, 'r', f.sparks[b + 2]); set(s, 'opacity', f.sparks[b + 3]) }
    }
  }
  // nothing on screen: park; the IntersectionObserver kicks the loop when one scrolls back in
  for (const i of insts) if (i.visible) { raf = requestAnimationFrame(tick); return }
}

/** Register a rendered Crewmate svg. `sim` is the one that produced its first frame. Returns the cleanup. */
export function register(svg: SVGSVGElement, sim: Sim, cfg: () => Cfg): () => void {
  const i: Inst = {
    sim, svg, cfg, g: q(svg, 'g'), body: q(svg, 'body'), tint: q(svg, 'tint'), eyes: q(svg, 'eyes'), eyeL: q(svg, 'eyeL'), eyeR: q(svg, 'eyeR'), ex: q(svg, 'ex'), clip: svg.querySelector('[data-c="clip"]'),
    dots: qa(svg, 'dot', 3), sparks: qa(svg, 'spark', 6), zs: qa(svg, 'z', 2),
    visible: true, last: performance.now(), next: 0, rect: null, rectT: 0, outline: cfg().outline, tintOn: false, exOn: false,
  }
  insts.add(i); byEl.set(svg, i); observer()?.observe(svg)
  kick()
  return () => { insts.delete(i); byEl.delete(svg); io?.unobserve(svg) }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', (e) => { px = e.clientX; py = e.clientY; pt = performance.now() / 1000; kick() }, { passive: true })
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden
    if (!hidden) { const n = performance.now(); for (const i of insts) i.last = n; kick() }
  })
  window.addEventListener('blur', () => { clearTimeout(blurTimer); blurTimer = window.setTimeout(() => { blurPaused = true }, 10_000) })
  window.addEventListener('focus', () => { clearTimeout(blurTimer); if (blurPaused) { blurPaused = false; const n = performance.now(); for (const i of insts) i.last = n; kick() } })
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
  if (mq) { reduced = mq.matches; mq.addEventListener('change', (e) => { reduced = e.matches }) }
}

export { createSim }
/** Test hook: number of live instances. */
export const liveCount = () => insts.size
