import type { AgentStatus } from '@grokbot/protocol'
import { useEffect, useMemo, useRef } from 'react'
import {
  CLIPS, EXPRESSIONS, EXPR_MORPH_S, IDLE_TAIL_MS, TRANSITION_S, blinkAt, blobParams, clamp, framePath,
  gazeFromPointer, isOrdered, mixEyes, mixPose, mulberry32, resolveState, shuffleBag, smooth, staticFrame, stateClips, wrap,
  type BlobParams, type BlobState, type Clip, type EyeParams, type Pose,
} from '../lib/blob'

export type BlobEvent = 'finished' | 'failed'
export const BLOB_SIZES = { xs: 16, sm: 24, md: 36, lg: 64, xl: 96 } as const
export type BlobSize = keyof typeof BLOB_SIZES

interface Props {
  seed: string
  /** Bot colour; falls back to the seeded palette colour. */
  color?: string
  status?: AgentStatus
  /** Brief reaction after a turn settles (held ~8 s once the Bot is idle). */
  event?: BlobEvent | null
  /** Epoch ms the event happened (default: when first seen). */
  eventAt?: number
  size?: BlobSize | number
  /** Quiet outline in the status colour. */
  ring?: boolean
  fps?: 30 | 60
  /** Eyes follow the pointer (Bot editor preview). */
  followPointer?: boolean
  /** Never freeze when idle (hero / empty states). */
  alive?: boolean
  /** Change to play a spin + bounce. */
  pokeKey?: string | number
  /** Force a state (gallery / previews); bypasses status mapping. */
  state?: BlobState
}

// ------------------------------------------------------------------ shared engine
interface Ctl {
  svg: SVGSVGElement
  path: SVGPathElement
  params: BlobParams
  rnd: () => number
  compact: boolean
  fps: number
  alive: boolean
  follow: boolean
  forced?: BlobState
  status: AgentStatus
  event: BlobEvent | null
  eventPerf: number
  statusAt: number
  busyAt: number
  idleSince: number
  stateIdleAt: number
  wakeUntil: number
  visible: boolean
  hover: boolean
  frozen: boolean
  frozenAt: number
  last: number
  state: BlobState
  bag: Clip[]
  bagI: number
  clip: Clip
  lastClip?: Clip
  clipStart: number
  override?: { at: number }
  lastPose: Pose
  bridgeFrom?: Pose
  bridgeAt: number
  exprName: keyof typeof EXPRESSIONS
  eyes: EyeParams
  eyeFrom: EyeParams
  eyeAt: number
  gaze: { x: number; y: number }
  gazeT: { x: number; y: number }
}

const all = new Set<Ctl>()
const byEl = new WeakMap<Element, Ctl>()
let raf = 0
let reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
let io: IntersectionObserver | undefined

function kick() { if (!raf && !reduced && !document.hidden) raf = requestAnimationFrame(frame) }
function wake(c: Ctl, now = performance.now()) {
  if (c.frozen) { c.clipStart += now - c.frozenAt; c.frozen = false }
  kick()
}

function startClip(c: Ctl, clip: Clip, now: number, bridge: boolean) {
  if (bridge) { c.bridgeFrom = c.lastPose; c.bridgeAt = now }
  c.lastClip = c.clip
  c.clip = clip
  c.clipStart = now
}
function enter(c: Ctl, st: BlobState, now: number) {
  c.state = st
  if (st === 'idle') c.stateIdleAt = now
  const base = stateClips(st, c.compact)
  c.bag = isOrdered(st) ? base : shuffleBag(base, c.rnd, c.clip)
  c.bagI = 0
  startClip(c, c.bag[0], now, true)
}

function currentState(c: Ctl, now: number): BlobState {
  if (c.forced) return c.forced
  const st = resolveState({
    status: c.status, event: c.eventPerf >= c.busyAt ? c.event : null, statusAge: now - c.statusAt, eventAge: now - Math.max(c.eventPerf, c.idleSince),
  })
  if (c.state === 'drowsy' && st !== 'drowsy') c.wakeUntil = now + 1600
  return now < c.wakeUntil && st !== 'drowsy' ? 'waking' : st
}

function tick(c: Ctl, now: number) {
  const dt = clamp((now - c.last) / 1000, 0, 0.1)
  c.last = now
  const st = currentState(c, now)
  if (st !== c.state) enter(c, st, now)

  let def = CLIPS[c.override ? 'doneB' : c.clip]
  if (c.override && now - c.override.at > def.dur * 1000) { c.override = undefined; startClip(c, c.clip, now, true); def = CLIPS[c.clip] }
  let t = c.override ? (now - c.override.at) / 1000 : (now - c.clipStart) / 1000
  if (!c.override && t >= def.dur) { // next clip in the bag
    c.clipStart += def.dur * 1000
    t -= def.dur
    c.bagI++
    if (c.bagI >= c.bag.length) {
      if (isOrdered(c.state) || c.bag.length === 1) c.bagI = c.bag.length - 1
      else { c.bag = shuffleBag(c.bag, c.rnd, c.clip); c.bagI = 0 }
    }
    c.lastClip = c.clip
    c.clip = c.bag[c.bagI]
    def = CLIPS[c.clip]
  }

  let pose = def.pose(Math.max(0, t))
  pose = { ...pose, yaw: wrap(pose.yaw), pitch: wrap(pose.pitch), roll: wrap(pose.roll) }
  if (c.bridgeFrom) {
    const u = (now - c.bridgeAt) / 1000 / TRANSITION_S
    if (u >= 1) c.bridgeFrom = undefined
    else pose = mixPose(c.bridgeFrom, pose, smooth(u))
  }
  c.lastPose = pose

  // expression morph
  if (def.expr !== c.exprName) { c.eyeFrom = c.eyes; c.exprName = def.expr; c.eyeAt = now }
  const mu = (now - c.eyeAt) / 1000 / EXPR_MORPH_S
  c.eyes = mixEyes(c.eyeFrom, EXPRESSIONS[c.exprName], mu)
  const blink = c.compact || mu < 1 ? 1 : blinkAt(c.params, now / 1000, def.blink ?? 1)

  if (c.follow) {
    const k = 1 - 0.86 ** (dt * 60)
    c.gaze = { x: c.gaze.x + (c.gazeT.x - c.gaze.x) * k, y: c.gaze.y + (c.gazeT.y - c.gaze.y) * k }
  }
  const idleDone = c.state === 'idle' && !c.override && !c.alive && !c.follow && !c.hover && now - c.stateIdleAt > IDLE_TAIL_MS
  c.path.setAttribute('d', framePath(c.params, { pose, eyes: c.eyes, blink: idleDone ? 1 : blink, gaze: c.follow ? c.gaze : undefined, compact: c.compact }))
  if (idleDone && mu >= 1) { c.frozen = true; c.frozenAt = now }
}

function frame(now: number) {
  raf = 0
  if (document.hidden || reduced) return
  let live = false
  for (const c of all) {
    if (!c.visible || c.frozen) continue
    if (now - c.last >= 1000 / c.fps - 2) tick(c, now)
    if (!c.frozen) live = true
  }
  if (live) raf = requestAnimationFrame(frame)
}

function drawStatic(c: Ctl) {
  const now = performance.now()
  c.path.setAttribute('d', framePath(c.params, staticFrame(currentState(c, now))))
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0 } else kick() })
  if (typeof matchMedia === 'function') {
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
      reduced = e.matches
      for (const c of all) { c.frozen = false; if (reduced) drawStatic(c) }
      kick()
    })
  }
}

function observe(c: Ctl) {
  io ??= typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((es) => {
      for (const e of es) { const c2 = byEl.get(e.target); if (c2) { c2.visible = e.isIntersecting; if (c2.visible) wake(c2) } }
    })
    : undefined
  io?.observe(c.svg)
}

// pointer-follow: one window listener while any follower exists
const onPointer = (e: PointerEvent) => {
  for (const c of all) {
    if (!c.follow) continue
    const r = c.svg.getBoundingClientRect()
    c.gazeT = gazeFromPointer(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2))
    wake(c)
  }
}
let followers = 0
function setFollow(c: Ctl, on: boolean) {
  if (c.follow === on) return
  c.follow = on
  followers += on ? 1 : -1
  if (on && followers === 1) window.addEventListener('pointermove', onPointer)
  if (!on) { c.gazeT = { x: 0, y: 0 }; c.gaze = { x: 0, y: 0 } }
  if (!on && followers === 0) window.removeEventListener('pointermove', onPointer)
}

function makeCtl(svg: SVGSVGElement, path: SVGPathElement, seed: string, px: number): Ctl {
  const now = performance.now()
  const params = blobParams(seed)
  const rnd = mulberry32(params.clipSeed)
  const compact = px <= 24
  const bag = shuffleBag(stateClips('idle', compact), rnd)
  const clip = bag[0]
  return {
    svg, path, params, rnd, compact, fps: 30, alive: false, follow: false, status: 'idle', event: null,
    eventPerf: -Infinity, statusAt: now, busyAt: -Infinity, idleSince: -Infinity, stateIdleAt: now, wakeUntil: 0,
    visible: true, hover: false, frozen: false, frozenAt: 0, last: 0, state: 'idle', bag, bagI: 0, clip,
    clipStart: now - rnd() * CLIPS[clip].dur * 1000, lastPose: CLIPS[clip].pose(0), bridgeAt: 0,
    exprName: 'neutral', eyes: EXPRESSIONS.neutral, eyeFrom: EXPRESSIONS.neutral, eyeAt: -Infinity,
    gaze: { x: 0, y: 0 }, gazeT: { x: 0, y: 0 },
  }
}

// ------------------------------------------------------------------ component
export function Blobotar({ seed, color, status = 'idle', event = null, eventAt, size = 'md', ring, fps = 30, followPointer, alive, pokeKey, state }: Props) {
  const px = typeof size === 'number' ? size : BLOB_SIZES[size]
  const svgRef = useRef<SVGSVGElement>(null)
  const pathRef = useRef<SVGPathElement>(null)
  const ctl = useRef<Ctl>()
  const initial = useMemo(() => framePath(blobParams(seed), staticFrame('idle')), [seed])
  const fill = color || blobParams(seed).color

  // create / destroy
  useEffect(() => {
    const c = makeCtl(svgRef.current!, pathRef.current!, seed, px)
    ctl.current = c
    all.add(c); byEl.set(c.svg, c); observe(c)
    return () => { setFollow(c, false); all.delete(c); byEl.delete(c.svg); io?.unobserve(c.svg); ctl.current = undefined }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // props -> controller
  const lastPoke = useRef(pokeKey)
  useEffect(() => {
    const c = ctl.current
    if (!c) return
    const now = performance.now()
    if (c.params.seed !== seed || c.compact !== (px <= 24)) {
      Object.assign(c, makeCtl(c.svg, c.path, seed, px), { svg: c.svg, path: c.path, visible: c.visible, hover: c.hover, follow: c.follow })
    }
    if (c.status !== status) {
      c.status = status; c.statusAt = now
      if (status === 'idle') c.idleSince = now
      else c.busyAt = now
    }
    const prevEvent = c.event
    c.event = event
    if (event) { if (eventAt) c.eventPerf = now - (Date.now() - eventAt); else if (prevEvent !== event) c.eventPerf = now }
    c.forced = state
    c.fps = fps
    c.alive = !!alive
    setFollow(c, !!followPointer)
    if (pokeKey !== lastPoke.current) { lastPoke.current = pokeKey; c.override = { at: now }; c.bridgeFrom = c.lastPose; c.bridgeAt = now }
    if (reduced) drawStatic(c)
    wake(c, now)
  }, [seed, px, status, event, eventAt, state, fps, alive, followPointer, pokeKey])

  return (
    <svg
      ref={svgRef} className={`blobotar st-${status}${ring ? ' ringed' : ''}`}
      width={px} height={px} viewBox="0 0 100 100" aria-hidden="true"
      style={{ ['--ring' as string]: `var(--st-${status}, transparent)` }}
      onPointerEnter={() => { const c = ctl.current; if (c) { c.hover = true; wake(c) } }}
      onPointerLeave={() => { const c = ctl.current; if (c) { c.hover = false; c.stateIdleAt = performance.now(); wake(c) } }}
    >
      <path ref={pathRef} d={initial} fill={fill} fillRule="evenodd" />
    </svg>
  )
}
