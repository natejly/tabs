/**
 * Pure, deterministic blob-avatar maths for Blobotar. No React, no DOM.
 * seed -> shape params; state -> clip / expression; (params, frame) -> one SVG path string.
 * The path is a single evenodd outline: body polygon + two eye polygons, so the eyes are knocked out.
 */
const TAU = Math.PI * 2
const D2R = Math.PI / 180

export function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return h >>> 0
}
export function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, u: number) => a + (b - a) * u
const smooth = (u: number) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u) }
const easeOut = (u: number) => 1 - (1 - clamp(u, 0, 1)) ** 3
const r1 = (n: number) => Math.round(n * 10) / 10
/** Wrap degrees to [-180, 180). */
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180

/** A stored `emoji` field doubles as a seed when it is a 4+ char base36 string. */
export const looksLikeSeed = (s?: string): s is string => !!s && s.length >= 4 && /^[a-z0-9]+$/.test(s)
export const newSeed = (): string => Math.random().toString(36).slice(2, 8).padEnd(6, '0')

// ---------------------------------------------------------------- palette
export const PALETTE = [
  '#936439', '#ff263c', '#ff6700', '#ff9800', '#00c972', '#00bca6', '#1084fe', '#9159fe', '#ff309b', '#777777',
] as const
export const paletteColor = (seed: string): string => PALETTE[fnv1a(seed + ':color') % PALETTE.length]

// ---------------------------------------------------------------- bodies
const N = 96
export const VARIANTS = ['blob', 'cloud', 'squircle', 'clover', 'teardrop', 'hex', 'flower', 'heart'] as const
/** Eye-line offset (R units) per variant so the face sits in the visual centre. */
const FACE_Y = [0, 0.02, 0, 0, 0.22, 0, 0.02, -0.04]

function rawPoint(v: number, t: number): [number, number] {
  const c = Math.cos(t), s = Math.sin(t)
  let r = 1
  switch (v) {
    case 0: return [c, s * 0.94]
    case 1: r = 0.88 + 0.1 * Math.cos(5 * t); break
    case 2: r = 0.95 / (c ** 4 + s ** 4) ** 0.25; break
    case 3: r = 0.84 + 0.15 * Math.cos(4 * t); break
    case 4: { // teardrop, tip up
      const y = s, k = 0.5 + 0.5 * ((y + 1) / 2)
      return [c * k, y < 0 ? y * 1.1 : y]
    }
    case 5: { // soft hexagon: polygon blended with circle
      const m = ((((t + Math.PI / 6) % (TAU / 6)) + TAU / 6) % (TAU / 6)) - TAU / 12
      r = 0.5 * (0.866 / Math.cos(m)) * 1.06 + 0.5 * 0.96; break
    }
    case 6: r = 0.87 + 0.1 * Math.cos(6 * t); break
    default: { // chubby heart
      const hx = (16 * Math.sin(t) ** 3) / 17
      const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17
      return [lerp(c, hx, 0.55), lerp(s, hy, 0.55)]
    }
  }
  return [c * r, s * r]
}

const bodyCache: (Float64Array | undefined)[] = []
/** Unit outline (bbox half-extent 1, centred), N points. */
function baseBody(v: number): Float64Array {
  if (bodyCache[v]) return bodyCache[v]!
  const raw: [number, number][] = []
  for (let i = 0; i < N; i++) raw.push(rawPoint(v, (i / N) * TAU - Math.PI / 2))
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1])
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2
  const ext = Math.max(Math.max(...xs) - cx, Math.max(...ys) - cy)
  const out = new Float64Array(N * 2)
  raw.forEach((p, i) => { out[i * 2] = (p[0] - cx) / ext; out[i * 2 + 1] = (p[1] - cy) / ext })
  return (bodyCache[v] = out)
}

export interface BlobParams {
  seed: string
  variant: number
  color: string
  /** Seeded, wobbled unit outline. */
  body: Float64Array
  faceY: number
  eyeGap: number
  eyeScale: number
  blinkPeriod: number
  blinkPhase: number
  /** Drives clip order and phase so a list of Bots does not move in sync. */
  clipSeed: number
}

const paramCache = new Map<string, BlobParams>()
export function blobParams(seed: string): BlobParams {
  const hit = paramCache.get(seed)
  if (hit) return hit
  const rnd = mulberry32(fnv1a(seed))
  const variant = Math.floor(rnd() * VARIANTS.length)
  const base = baseBody(variant)
  const a2 = (variant === 0 ? 0.035 : 0.015) * (0.4 + rnd()), p2 = rnd() * TAU
  const a3 = (variant === 0 ? 0.03 : 0.012) * (0.4 + rnd()), p3 = rnd() * TAU
  const body = new Float64Array(N * 2)
  for (let i = 0; i < N; i++) {
    const x = base[i * 2], y = base[i * 2 + 1], f = Math.atan2(y, x)
    const k = 1 + a2 * Math.sin(2 * f + p2) + a3 * Math.sin(3 * f + p3)
    body[i * 2] = x * k; body[i * 2 + 1] = y * k
  }
  const p: BlobParams = {
    seed, variant, color: paletteColor(seed), body,
    faceY: FACE_Y[variant],
    eyeGap: 0.96 + rnd() * 0.16, eyeScale: 1.08 + rnd() * 0.16,
    blinkPeriod: 2.6 + rnd() * 2.8, blinkPhase: rnd() * 10,
    clipSeed: fnv1a(seed + ':clips'),
  }
  if (paramCache.size > 500) paramCache.clear()
  paramCache.set(seed, p)
  return p
}

// ---------------------------------------------------------------- eyes / expressions
/** All lengths in body-radius units. `tilt` degrees (left eye; right is mirrored), `bend` curves the spine. */
export interface EyeParams { w: number; h: number; tilt: number; bend: number; dy: number }
export type Expression = 'neutral' | 'happy' | 'focused' | 'sleepy' | 'surprised' | 'sad' | 'calm'
export const EXPRESSIONS: Record<Expression, EyeParams> = {
  neutral: { w: 0.26, h: 0.57, tilt: 0, bend: 0, dy: 0 },
  happy: { w: 0.2, h: 0.5, tilt: 90, bend: -0.2, dy: 0.07 },
  focused: { w: 0.26, h: 0.42, tilt: -12, bend: 0, dy: 0.02 },
  sleepy: { w: 0.15, h: 0.5, tilt: 90, bend: 0.08, dy: 0.05 },
  surprised: { w: 0.36, h: 0.8, tilt: 0, bend: 0, dy: -0.03 },
  sad: { w: 0.26, h: 0.55, tilt: 26, bend: 0, dy: 0.03 },
  calm: { w: 0.28, h: 0.32, tilt: 0, bend: 0, dy: 0.02 },
}
export const EXPR_MORPH_S = 0.28
export const BLINK_S = 0.26
export const BLINK_MIN = 0.42

/** Interpolates expression eyes; u=0 gives `a`, u=1 gives `b` exactly. */
export function mixEyes(a: EyeParams, b: EyeParams, u: number): EyeParams {
  if (u <= 0) return a
  if (u >= 1) return b
  const e = easeOut(u)
  return { w: lerp(a.w, b.w, e), h: lerp(a.h, b.h, e), tilt: lerp(a.tilt, b.tilt, e), bend: lerp(a.bend, b.bend, e), dy: lerp(a.dy, b.dy, e) }
}

/** Eye openness 1 (open) .. BLINK_MIN at time t; one seeded blink per (jittered) period. */
export function blinkAt(p: BlobParams, t: number, rate = 1): number {
  const per = p.blinkPeriod / rate
  const tt = t + p.blinkPhase
  const n = Math.floor(tt / per)
  const start = (0.15 + 0.7 * mulberry32(fnv1a(p.seed + n))()) * (per - BLINK_S)
  const u = (tt - n * per - start) / BLINK_S
  if (u < 0 || u > 1) return 1
  return 1 - (1 - BLINK_MIN) * smooth(1 - Math.abs(u * 2 - 1))
}

// ---------------------------------------------------------------- pose
export interface Pose { x: number; y: number; zoom: number; yaw: number; pitch: number; roll: number; sx: number; sy: number }
export const REST: Pose = { x: 0, y: 0, zoom: 1, yaw: 0, pitch: 0, roll: 0, sx: 1, sy: 1 }
const P = (o: Partial<Pose>): Pose => ({ ...REST, ...o })
export function mixPose(a: Pose, b: Pose, u: number): Pose {
  return {
    x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), zoom: lerp(a.zoom, b.zoom, u),
    yaw: lerp(a.yaw, b.yaw, u), pitch: lerp(a.pitch, b.pitch, u), roll: lerp(a.roll, b.roll, u),
    sx: lerp(a.sx, b.sx, u), sy: lerp(a.sy, b.sy, u),
  }
}

export type Clip =
  | 'idleB' | 'idleA' | 'idleD' | 'workA' | 'workB' | 'workC' | 'workD'
  | 'think' | 'wait' | 'wake' | 'doneA' | 'doneB' | 'fail' | 'blocked' | 'drowsy'
export interface ClipDef { dur: number; once?: boolean; expr: Expression; blink?: number; pose: (t: number) => Pose }

const S = Math.sin
const w = (t: number, d: number) => (TAU * t) / d
export const CLIPS: Record<Clip, ClipDef> = {
  idleB: { dur: 4, expr: 'neutral', pose: (t) => { const a = w(t, 4); return P({ zoom: 1 + 0.02 * S(a), roll: -0.4 + 2.1 * S(a), yaw: -1.5 + 7 * S(a + 1), y: 0.008 * S(2 * a), sx: 1 + 0.012 * S(2 * a), sy: 1 - 0.012 * S(2 * a) }) } },
  idleA: { dur: 6, expr: 'neutral', pose: (t) => { const a = w(t, 6); return P({ yaw: 20 * S(a) + 6 * S(2 * a), roll: -3 * S(a + 0.5), pitch: 4 * S(2 * a), zoom: 1 + 0.015 * S(2 * a) }) } },
  idleD: { dur: 6, expr: 'neutral', blink: 2.2, pose: (t) => { const a = w(t, 6); return P({ sx: 1 + 0.035 * S(2 * a), sy: 1 - 0.035 * S(2 * a), roll: 3 * S(a), yaw: 4 * S(a + 2) }) } },
  workA: { dur: 8, expr: 'focused', pose: (t) => { const f = smooth((t - 2) / 2.2); return P({ pitch: 360 * f, y: -0.06 * S(Math.PI * f), roll: 4 * S(w(t, 8) * 3), zoom: 1 + 0.03 * S(w(t, 8) * 2) }) } },
  workB: { dur: 4.8, expr: 'focused', pose: (t) => { const f = smooth((t - 1) / 1.8); const a = w(t, 4.8); return P({ yaw: 360 * f, zoom: 0.94 + 0.08 * S(a), y: -0.03 * S(Math.PI * f) }) } },
  workC: { dur: 5, expr: 'focused', pose: (t) => { const a = w(t, 5); return P({ pitch: 10 * S(2 * a), roll: 5 * S(3 * a), yaw: 10 * S(a) }) } },
  workD: { dur: 5, expr: 'focused', pose: (t) => { const a = w(t, 5); return P({ y: -0.045 * Math.abs(S(3 * a)), sy: 1 + 0.04 * Math.cos(6 * a), sx: 1 - 0.03 * Math.cos(6 * a), roll: 4 * S(a) }) } },
  think: { dur: 5, expr: 'focused', pose: (t) => { const a = w(t, 5); return P({ roll: 6 * S(a), yaw: 12 * S(a / 2 + 1), pitch: 10 + 3 * S(2 * a), zoom: 1 + 0.015 * S(2 * a) }) } },
  wait: { dur: 4, expr: 'neutral', pose: (t) => { const a = w(t, 4); return P({ pitch: 16, yaw: 14 * S(a), roll: 2 * S(a), y: 0.01 * S(2 * a) }) } },
  wake: { dur: 1.6, once: true, expr: 'surprised', pose: (t) => { const u = clamp(t / 1.6, 0, 1); const pop = 0.85 + 0.23 * easeOut(u / 0.4) - (u > 0.4 ? 0.08 * smooth((u - 0.4) / 0.6) : 0); return P({ zoom: pop, y: -0.05 * S(Math.PI * Math.min(1, u * 1.6)) }) } },
  doneA: { dur: 3.7, expr: 'happy', pose: (t) => { const a = w(t, 3.7); return P({ sx: 1 + 0.05 * S(a), sy: 1 - 0.05 * S(a), roll: 3 * S(2 * a), y: -0.01 * Math.abs(S(a)) }) } },
  doneB: { dur: 1.9, once: true, expr: 'happy', pose: (t) => {
    const spin = smooth(t / 1.3), lift = Math.max(0, S(Math.PI * clamp(t / 0.62, 0, 1))) * (t < 0.62 ? 1 : 0)
    const land = t > 0.62 && t < 1 ? S(Math.PI * (t - 0.62) / 0.38) : 0
    return P({ yaw: 720 * spin, y: -0.3 * 0.4 * lift, sy: 1 + 0.08 * lift - 0.05 * land, sx: 1 - 0.04 * lift + 0.05 * land })
  } },
  fail: { dur: 3.4, expr: 'sad', pose: (t) => { const a = w(t, 3.4); return P({ pitch: -18 + 2 * S(a), y: 0.03, roll: 3 * S(a / 2), sy: 0.97 + 0.01 * S(a) }) } },
  blocked: { dur: 3, expr: 'sad', pose: (t) => { const a = w(t, 3); return P({ pitch: -12, yaw: 10 * S(a), roll: 2 * S(a + 1), y: 0.02 }) } },
  drowsy: { dur: 4.4, expr: 'sleepy', pose: (t) => { const a = w(t, 4.4); return P({ pitch: -10 + 8 * S(a), roll: 3 * S(a / 2), y: 0.03 + 0.01 * S(a), sy: 0.98 - 0.01 * S(a) }) } },
}
export const TRANSITION_S = 0.35

// ---------------------------------------------------------------- states
export type BlobState = 'idle' | 'thinking' | 'working' | 'waiting' | 'waking' | 'finished' | 'failed' | 'blocked' | 'drowsy'
export const BLOB_STATES: BlobState[] = ['idle', 'thinking', 'working', 'waiting', 'waking', 'finished', 'failed', 'blocked', 'drowsy']
export const SETTLE_HOLD_MS = 8000
export const BLOCKED_AFTER_MS = 45_000
export const DROWSY_AFTER_MS = 120_000
export const IDLE_TAIL_MS = 1400

const BAGS: Record<BlobState, Clip[]> = {
  idle: ['idleB', 'idleB', 'idleD', 'idleB', 'idleA'],
  thinking: ['think'],
  working: ['workA', 'workB', 'workC', 'workD'],
  waiting: ['wait'],
  waking: ['wake'],
  finished: ['doneB', 'doneA'],
  failed: ['fail'],
  blocked: ['blocked'],
  drowsy: ['drowsy'],
}
/** Ordered clips for a state; compact sizes get the simplest set. Non-looping bags play in order then repeat the last. */
export function stateClips(state: BlobState, compact = false): Clip[] {
  if (compact && state === 'idle') return ['idleB']
  if (compact && state === 'working') return ['workC', 'workD']
  return BAGS[state]
}
/** Seeded shuffled bag that never repeats a clip back to back (for idle / working). */
export function shuffleBag(clips: Clip[], rnd: () => number, last?: Clip): Clip[] {
  let out = [...clips]
  for (let tries = 0; tries < 40; tries++) {
    out = [...clips]
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]] }
    if (out.length < 2 || (out[0] !== last && out.every((c, i) => i === 0 || c !== out[i - 1]))) break
  }
  return out
}
export const isOrdered = (s: BlobState) => s === 'finished' || s === 'waking'

export interface StateInput {
  status: 'idle' | 'thinking' | 'working' | 'waiting'
  event?: 'finished' | 'failed' | null
  /** ms since status last changed */
  statusAge: number
  /** ms since the event applied (max of event time and returning to idle) */
  eventAge: number
}
export function resolveState(i: StateInput): BlobState {
  if (i.status === 'idle') return i.event && i.eventAge < SETTLE_HOLD_MS ? i.event : 'idle'
  if (i.status === 'waiting') return i.statusAge > DROWSY_AFTER_MS ? 'drowsy' : i.statusAge > BLOCKED_AFTER_MS ? 'blocked' : 'waiting'
  return i.status
}

// ---------------------------------------------------------------- rendering
export interface Frame {
  pose: Pose
  eyes: EyeParams
  /** 1 open .. BLINK_MIN */
  blink?: number
  /** each -1..1, y negative = up */
  gaze?: { x: number; y: number }
  /** fewer points, for sizes <= 24 px */
  compact?: boolean
}

const R = 44
const CAP = 9

/** Stadium outline for one (left) eye: CAP points per cap, bent along its spine, tilted. */
function eyeOutline(e: EyeParams, scale: number): [number, number][] {
  const hw = (e.w * scale) / 2, hh = (e.h * scale) / 2
  const s = Math.max(0, hh - hw)
  const ct = Math.cos(e.tilt * D2R), st = Math.sin(e.tilt * D2R)
  const pts: [number, number][] = []
  for (let i = 0; i <= CAP * 2 + 1; i++) {
    const top = i <= CAP
    const a = top ? (i / CAP) * Math.PI : Math.PI + ((i - CAP - 1) / CAP) * Math.PI
    const lx0 = Math.cos(a) * hw
    const ly = (top ? -s : s) - Math.sin(a) * hw
    const lx = lx0 + e.bend * scale * (1 - Math.min(1, (ly / hh) ** 2))
    pts.push([lx * ct - ly * st, lx * st + ly * ct])
  }
  return pts
}

/** One SVG path (evenodd): body with two knocked-out eyes, in a 0..100 viewBox. */
export function framePath(p: BlobParams, f: Frame): string {
  const { pose } = f
  const yaw = pose.yaw + (f.gaze ? 20 * f.gaze.x : 0)
  const pitch = pose.pitch - (f.gaze ? 16 * f.gaze.y : 0)
  const cy = Math.cos(yaw * D2R), sy_ = Math.sin(yaw * D2R), cp = Math.cos(pitch * D2R), sp = Math.sin(pitch * D2R)
  const silX = 0.8 + 0.2 * Math.abs(cy), silY = 0.9 + 0.1 * Math.abs(cp)
  const cr = Math.cos(pose.roll * D2R), sr = Math.sin(pose.roll * D2R)
  const ox = 50 + pose.x * 100, oy = 50 + pose.y * 100
  const k = R * pose.zoom
  const step = f.compact ? 2 : 1
  let d = ''
  for (let i = 0; i < N; i += step) {
    const bx = p.body[i * 2] * silX * pose.sx * k, by = p.body[i * 2 + 1] * silY * pose.sy * k
    d += `${i ? 'L' : 'M'}${r1(ox + bx * cr - by * sr)} ${r1(oy + bx * sr + by * cr)}`
  }
  d += 'Z'
  // eyes: project face-plane points onto a unit sphere, rotate by yaw/pitch, orthographic
  const blink = f.blink ?? 1
  const outline = eyeOutline(f.eyes, p.eyeScale)
  const gap = (0.7 * p.eyeGap) / 2
  const fy0 = p.faceY + f.eyes.dy - 0.04
  for (const side of [-1, 1]) {
    const proj = (px: number, py: number): [number, number, number] => {
      const z = Math.sqrt(Math.max(0, 1 - px * px - py * py))
      const z1 = -px * sy_ + z * cy, x1 = px * cy + z * sy_
      return [x1, py * cp - z1 * sp, py * sp + z1 * cp]
    }
    const c = proj(side * gap, fy0)
    if (c[2] < 0.05) continue // back-facing
    let e = ''
    for (let i = 0; i < outline.length; i++) {
      const [ex, ey] = outline[i]
      const q = proj(side * (gap - ex), fy0 + ey)
      // blink squeezes toward the eye centre line (screen space)
      const px = q[0], py = c[1] + (q[1] - c[1]) * blink
      const X = ox + (px * pose.sx * silX) * k * 0.98 * cr - (py * pose.sy * silY) * k * 0.98 * sr
      const Y = oy + (px * pose.sx * silX) * k * 0.98 * sr + (py * pose.sy * silY) * k * 0.98 * cr
      e += `${i ? 'L' : 'M'}${r1(X)} ${r1(Y)}`
    }
    d += e + 'Z'
  }
  return d
}

/** Settled frame for a state (reduced motion, data URLs): clip t=0 pose for loops, end pose for one-shots. */
export function staticFrame(state: BlobState): Frame {
  const clip = CLIPS[stateClips(state)[state === 'finished' ? 1 : 0]]
  return { pose: clip.once ? clip.pose(clip.dur) : clip.pose(0), eyes: EXPRESSIONS[clip.expr], blink: 1 }
}
export const staticPath = (seed: string, state: BlobState = 'idle'): string => framePath(blobParams(seed), staticFrame(state))

/** Static SVG data URL (tray / notifications). `bg` adds a backing disc. */
export function blobDataUrl(seed: string, opts: { color?: string; state?: BlobState; bg?: string } = {}): string {
  const p = blobParams(seed)
  const back = opts.bg ? `<circle cx="50" cy="50" r="50" fill="${opts.bg}"/>` : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="56" height="56">${back}<path fill-rule="evenodd" fill="${opts.color || p.color}" d="${framePath(p, staticFrame(opts.state ?? 'idle'))}"/></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

/** Normalised gaze (-1..1) from a pointer position relative to a box centre. */
export function gazeFromPointer(dx: number, dy: number, reach = 220): { x: number; y: number } {
  return { x: clamp(dx / reach, -1, 1), y: clamp(dy / reach, -1, 1) }
}
export { clamp, smooth, wrap }
