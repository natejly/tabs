// Crewmate engine: pure geometry and motion (no DOM). Ported from the design canvas (Agent.dc.html): a polar-radius body sampled at N points,
// Catmull-Rom to cubic Bezier, spring morph between shapes, per-mood eye recipes and body motion. The ticker (ticker.ts) owns time and the DOM.
// Differences from the canvas, all for cost: N/EN shrink with size, springs substep so low frame rates stay stable, and each step reports what changed
// so the writer can skip untouched attributes.

export const MATE_SHAPE_IDS = ['squircle', 'circle', 'pebble', 'triangle', 'drop', 'flower', 'hex', 'blob'] as const
export type Shape = (typeof MATE_SHAPE_IDS)[number]
export const MOOD_IDS = ['idle', 'happy', 'thinking', 'working', 'waiting', 'surprised', 'sad', 'error', 'sleepy', 'done', 'love', 'watching', 'notice'] as const
export type Mood = (typeof MOOD_IDS)[number]

/** The app's AvatarMood (plugins/avatar/mood.ts) to the engine mood. `speaking` is idle plus a gentle talk bob (see TALK_MOODS). */
export const APP_MOOD: Record<string, Mood> = {
  idle: 'idle', listening: 'thinking', thinking: 'thinking', speaking: 'idle', working: 'working', error: 'error',
  celebrating: 'done', surprised: 'surprised', sad: 'sad', sleeping: 'sleepy', approval: 'waiting', watching: 'watching',
}
export const TALK_MOODS: ReadonlySet<string> = new Set(['speaking'])

const TAU = Math.PI * 2
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const mod = (a: number, b: number) => ((a % b) + b) % b
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)

// ---- tables ---------------------------------------------------------------
interface Tables { N: number; EN: number; TH: Float64Array; CS: Float64Array; SN: Float64Array; HEART: Float64Array; radii: Map<string, Float64Array> }
const TABLES = new Map<string, Tables>()
export function getTables(N: number, EN: number): Tables {
  const key = `${N}/${EN}`
  let t = TABLES.get(key)
  if (t) return t
  const TH = new Float64Array(N), CS = new Float64Array(N), SN = new Float64Array(N)
  for (let i = 0; i < N; i++) { const a = -Math.PI / 2 + (TAU * i) / N; TH[i] = a; CS[i] = Math.cos(a); SN[i] = Math.sin(a) }
  const raw: number[][] = []
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9
  for (let i = 0; i < EN; i++) {
    const a = (TAU * i) / EN, x = 16 * Math.pow(Math.sin(a), 3), y = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))
    raw.push([x, y]); minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y)
  }
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2, hw = (maxx - minx) / 2, hh = (maxy - miny) / 2
  const HEART = new Float64Array(EN * 2)
  raw.forEach((q, i) => { HEART[2 * i] = (q[0] - cx) / hw; HEART[2 * i + 1] = (q[1] - cy) / hh })
  t = { N, EN, TH, CS, SN, HEART, radii: new Map() }
  TABLES.set(key, t)
  return t
}

// ---- body radii -------------------------------------------------------------
function blur(arr: Float64Array, k: number, passes: number): Float64Array {
  const n = arr.length
  let out = Float64Array.from(arr)
  for (let p = 0; p < passes; p++) {
    const src = Float64Array.from(out)
    for (let i = 0; i < n; i++) { let s = 0; for (let j = -k; j <= k; j++) s += src[(i + j + n) % n]; out[i] = s / (2 * k + 1) }
  }
  return out
}
function scaleMax(arr: Float64Array, m: number): Float64Array {
  let mx = 0
  for (let i = 0; i < arr.length; i++) if (arr[i] > mx) mx = arr[i]
  const s = m / mx
  return arr.map((v) => v * s)
}
/** Regular polygon radius (1 at the vertices), vertex pointing at angle va. */
const polyR = (th: number, m: number, va: number) => {
  const u = mod(th - va + Math.PI / m, TAU / m) - Math.PI / m
  return Math.cos(Math.PI / m) / Math.cos(Math.PI / m - Math.abs(u))
}
const SHAPE_FN: Record<Shape, (th: number, t: number) => number> = {
  circle: () => 80,
  squircle: (th) => { const n = 4.5, c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th)); return 74 * Math.pow(Math.pow(c, n) + Math.pow(s, n), -1 / n) },
  pebble: (th) => {
    const a = 88, b = 70, c = Math.cos(th), s = Math.sin(th)
    let r = (a * b) / Math.sqrt(b * b * c * c + a * a * s * s)
    if (s > 0) r *= 1 - 0.13 * s * s
    return r
  },
  triangle: (th) => 98 * polyR(th, 3, -Math.PI / 2),
  drop: (th) => {
    const c = 64, d = 110, al = Math.acos(c / d), dl = Math.abs(mod(th + Math.PI / 2 + Math.PI, TAU) - Math.PI)
    return dl < al ? c / Math.cos(al - dl) : c
  },
  flower: (th) => 72 * (1 + 0.14 * Math.cos(5 * (th + Math.PI / 2))),
  hex: (th) => 86 * polyR(th, 6, 0),
  blob: (th, t) => 74 * (1 + 0.09 * Math.sin(2 * th + 0.5 * t) + 0.07 * Math.sin(3 * th - 0.4 * t + 1.3) + 0.04 * Math.sin(5 * th + 0.7 * t + 2)),
}
/** cy: body offset; ey: eye offset (shapes with a heavy bottom put the eyes lower). */
export const SHAPE_OFFSET: Record<Shape, { cy: number; ey: number }> = {
  circle: { cy: 0, ey: 0 }, squircle: { cy: 0, ey: 0 }, pebble: { cy: 2, ey: -2 }, triangle: { cy: 20, ey: 10 },
  drop: { cy: 18, ey: 12 }, flower: { cy: 0, ey: 0 }, hex: { cy: 0, ey: 0 }, blob: { cy: 0, ey: 0 },
}
/** Pointer travel of the eyes per shape: narrow-topped bodies leave less room, so the eyes stay inside the silhouette. */
const LOOK_SCALE: Record<Shape, number> = { circle: 1, squircle: 1, pebble: 1, triangle: 0.4, drop: 0.7, flower: 1, hex: 1, blob: 1 }
const known = (s: string): s is Shape => (MATE_SHAPE_IDS as readonly string[]).includes(s)
/** Body radii for a shape at N samples (blob is time-varying; the rest are cached by the caller). Smoothed shapes keep their corners soft. */
export function buildRadii(T: Tables, name: Shape, t: number, out?: Float64Array): Float64Array {
  const fn = SHAPE_FN[name], a = out ?? new Float64Array(T.N)
  for (let i = 0; i < T.N; i++) a[i] = fn(T.TH[i], t)
  // the blur width is in samples, so it scales with N to keep the same corner radius
  const k = (n: number) => Math.max(1, Math.round((n * T.N) / 72))
  if (name === 'triangle') return scaleMax(blur(a, k(2), 2), 96)
  if (name === 'hex') return scaleMax(blur(a, k(2), 1), 86)
  if (name === 'drop') return scaleMax(blur(a, k(1), 2), 104)
  return a
}

// ---- paths ---------------------------------------------------------------------
const rnd = (v: number, P: number) => Math.round(v * P) / P
/** Closed Catmull-Rom spline through n points (flat xy), as cubic Beziers. */
function closed(px: Float64Array, n: number, P: number): string {
  let d = 'M' + rnd(px[0], P) + ' ' + rnd(px[1], P)
  for (let i = 0; i < n; i++) {
    const i0 = ((i - 1 + n) % n) * 2, i1 = i * 2, i2 = ((i + 1) % n) * 2, i3 = ((i + 2) % n) * 2
    d += 'C' + rnd(px[i1] + (px[i2] - px[i0]) / 6, P) + ' ' + rnd(px[i1 + 1] + (px[i2 + 1] - px[i0 + 1]) / 6, P) + ' ' +
      rnd(px[i2] - (px[i3] - px[i1]) / 6, P) + ' ' + rnd(px[i2 + 1] - (px[i3 + 1] - px[i1 + 1]) / 6, P) + ' ' + rnd(px[i2], P) + ' ' + rnd(px[i2 + 1], P)
  }
  return d + 'Z'
}
export function bodyPath(T: Tables, R: ArrayLike<number>, off: number, P = 100): string {
  const pts = new Float64Array(T.N * 2)
  for (let i = 0; i < T.N; i++) { const r = Math.max(8, R[i] - off); pts[2 * i] = r * T.CS[i]; pts[2 * i + 1] = r * T.SN[i] }
  return closed(pts, T.N, P)
}

const eyePts = new Float64Array(64 * 2)
/** One eye as a single closed path. side: +1 left eye (inner = +x), -1 right eye. Returns the path and (via `bounds`) leaves the points in `eyePts` for tests. */
export function eyePath(T: Tables, cx: number, cy: number, w: number, h: number, rd: number, sl: number, drop: number, lo: number, ar: number, he: number, side: number, P = 100): string {
  const a = w / 2, b = h / 2, ratio = Math.min(w, h) / Math.max(w, h)
  const n = 2 + 1.8 * (1 - ratio) * rd + (1 - rd) * 4
  const tn = Math.tan((sl * Math.PI) / 180), EN = T.EN
  for (let i = 0; i < EN; i++) {
    const phi = -Math.PI / 2 + (TAU * i) / EN, c = Math.cos(phi), s = Math.sin(phi)
    const r = Math.pow(Math.pow(Math.abs(c) / a, n) + Math.pow(Math.abs(s) / b, n), -1 / n)
    let x = r * c, y = r * s
    if (he > 0.001) { x = lerp(x, T.HEART[2 * i] * a, he); y = lerp(y, T.HEART[2 * i + 1] * b, he) }
    if (drop > 0.001 || Math.abs(sl) > 0.5) { const ly = Math.min(b - 1, -b + drop * h + tn * x * side); if (y < ly) y = ly }
    if (lo > 0.001) { const lb = b - lo * h; if (y > lb) y = lb }
    if (ar > 0.001) y += ar * 0.42 * w * ((x / a) * (x / a) - 0.5)
    eyePts[2 * i] = cx + x; eyePts[2 * i + 1] = cy + y
  }
  return closed(eyePts, EN, P)
}
/** The points of the last eyePath call (copy). */
export const lastEyePoints = (EN: number): Float64Array => eyePts.slice(0, EN * 2)

// ---- springs, hop --------------------------------------------------------------
function hop(u: number, H: number, out: { y: number; s: number }) {
  if (u < 0.14) { const k = u / 0.14; out.y = 5 * Math.sin((k * Math.PI) / 2); out.s = 0.14 * Math.sin((k * Math.PI) / 2) }
  else if (u < 0.64) { const q = (u - 0.14) / 0.5; out.y = 5 - (H + 5) * 4 * q * (1 - q); out.s = -0.12 * Math.sin(q * Math.PI) }
  else { const w = u - 0.64; out.y = 5 * Math.exp(-w * 9); out.s = 0.2 * Math.exp(-w * 9) * Math.cos(w * 26) }
}

// ---- moods ---------------------------------------------------------------------
const EK = ['w', 'h', 'rd', 'gap', 'y', 'lx', 'ly', 'sl', 'dr', 'dr2', 'lo', 'ar', 'he'] as const
export interface MoodDef {
  w: number; h: number; rd: number; gap: number; y: number; lx: number; ly: number; sl: number; dr: number; dr2: number; lo: number; ar: number; he: number
  sq: number; by: number; rot: number; wob: number; wf: number; ring: number; sac: number; trk: number; bl: number; bd: number
  br: number; brf: number; dots: number; zz: number; spark: number; err: number
}
const BASE: MoodDef = {
  w: 16, h: 34, rd: 1, gap: 44, y: 0, lx: 0, ly: 0, sl: 0, dr: 0, dr2: 0, lo: 0, ar: 0, he: 0,
  sq: 0, by: 0, rot: 0, wob: 1.2, wf: 1, ring: 0, sac: 1, trk: 1, bl: 1, bd: 0.12, br: 1, brf: 0.25, dots: 0, zz: 0, spark: 0, err: 0,
}
const mk = (o: Partial<MoodDef>): MoodDef => ({ ...BASE, ...o })
export const MOODS: Record<Mood, MoodDef> = {
  idle: mk({}),
  happy: mk({ w: 30, h: 9, gap: 48, y: -2, ar: 1, wob: 1.8, sac: 0.3, trk: 1 }),
  thinking: mk({ w: 15, h: 30, lx: 6, ly: -5, dr2: 0.4, sl: 6, rot: 6, sac: 0.25, trk: 0.3, wob: 1, wf: 1.6, ring: 3.2, dots: 1 }),
  working: mk({ w: 20, h: 24, dr: 0.28, sl: 10, lo: 0.08, ly: 4, y: 3, sac: 0.2, trk: 0.2, wob: 1.4, wf: 3, bl: 1.3 }),
  waiting: mk({ w: 17, h: 36, sac: 0, trk: 1, bl: 1.4, bd: 0.32, rot: 3.5, by: 3 }),
  surprised: mk({ w: 34, h: 37, gap: 52, sac: 0.1, trk: 1, sq: -0.1, wob: 1.5, bl: 2 }),
  sad: mk({ w: 18, h: 30, sl: -32, dr: 0.12, ly: 5, y: 5, sq: 0.1, by: 6, sac: 0.25, trk: 0.3, wob: 0.9, br: 0.6, brf: 0.18 }),
  error: mk({ w: 21, h: 27, sl: 40, dr: 0.2, gap: 46, sac: 0.15, trk: 1, err: 1 }),
  sleepy: mk({ w: 24, h: 5, y: 7, sq: 0.05, by: 7, rot: 2.5, sac: 0, trk: 0.3, br: 2.2, brf: 0.1, wob: 0.5, zz: 1, bl: 0 }),
  done: mk({ w: 30, h: 9, gap: 48, y: -2, ar: 1, spark: 1, wob: 1.5, sac: 0.2, trk: 1 }),
  love: mk({ w: 36, h: 33, gap: 52, he: 1, sac: 0.2, trk: 1, wob: 1.2 }),
  watching: mk({ w: 18, h: 30, y: -1, sac: 1.3, trk: 0.25, wob: 0.8, bl: 0.8 }), // eyes sweep side to side (gaze below); the body stays calm
  notice: mk({ w: 19, h: 39, gap: 46, sac: 0, bl: 0.9 }), // the mouse is on it: eyes open wider and stay on the pointer
}

// ---- level of detail --------------------------------------------------------------
/** 0: <=24px (breathing, blink, mood eyes, no wobble/ripple/particles), 1: 25-64px, 2: larger. */
export const lodFor = (size: number): 0 | 1 | 2 => (size <= 24 ? 0 : size <= 64 ? 1 : 2)
const LOD_N = [28, 40, 72], LOD_EN = [20, 24, 32], LOD_P = [10, 20, 100]
/** Target frames per second: by size, and idle characters that are not looking at the pointer drop lower. */
export function targetFps(size: number, mood: Mood, gazing: boolean): number {
  const base = [15, 30, 60][lodFor(size)]
  return mood === 'idle' && !gazing ? Math.min(base, size > 64 ? 30 : 20) : base
}

// ---- nudge ----------------------------------------------------------------------
// The wiggle/shake is reserved for a Bot that needs the owner (waiting, error) while its chat is not open: a burst on entering, then repeats.
export const NUDGE = { waiting: { every: 7, dur: 0.4 }, error: { every: 10, dur: 0.35 } } as const
export interface NudgeState { on: boolean; next: number; burstT: number; dur: number; amp: number; n: number }
export const newNudge = (): NudgeState => ({ on: false, next: 0, burstT: -1, dur: 0, amp: 1, n: 0 })
/** Advance the schedule by dt. `want` = the caller's nudge prop. Fires on entering, repeats every `every` seconds while wanted, stops (and cancels a running burst) when not. Error repeats at half strength. */
export function nudgeTick(s: NudgeState, want: boolean, mood: Mood, dt: number): void {
  const cfg = mood === 'waiting' ? NUDGE.waiting : mood === 'error' ? NUDGE.error : null
  if (!want || !cfg) { s.on = false; s.burstT = -1; s.n = 0; return }
  const fire = () => { s.burstT = 0; s.dur = cfg.dur; s.amp = mood === 'error' && s.n > 0 ? 0.5 : 1; s.n++; s.next = cfg.every }
  if (!s.on) { s.on = true; fire(); return }
  if (s.burstT >= 0) { s.burstT += dt; if (s.burstT >= s.dur) s.burstT = -1 }
  s.next -= dt
  if (s.next <= 0) fire()
}

// ---- sim -------------------------------------------------------------------------
const SPK = ['cy', 'eyo', ...EK.map((k) => 'e_' + k), 'sqb', 'byb', 'rotb', 'br', 'brf', 'wob', 'wf', 'ring', 'dots', 'zz', 'spark', 'err', 'gx', 'gy', 'lean', 'sqp', 'exs'] as const
const SI = Object.fromEntries(SPK.map((k, i) => [k, i])) as Record<(typeof SPK)[number], number>
const SUB = 1 / 60

export interface Frame {
  bodyD: string; bodyChanged: boolean
  eyeL: string; eyeR: string; eyesChanged: boolean
  tf: string; exTf: string; exO: number; tintOp: number
  /** True when the particle elements need writing (visible now, or just faded out). */
  fxChanged: boolean
  dots: number[]; zs: number[]; sparks: number[]
}
export interface Sim {
  seed: number; t: number; moodT: number; mood: Mood | null; shape: Shape | null; N: number
  spx: Float64Array; spv: Float64Array; spi: Uint8Array
  cur: Float64Array | null; vel: Float64Array | null; tgt: Float64Array | null
  bph: number; wph: number; rph: number; sacT: number; sx: number; sy: number
  blT: number; blP: number; blDur: number; dbl: boolean; bo: number
  eyeKey: Float64Array; fxWas: boolean; bodyStale: boolean; wobWas: boolean
  talkT: number; nudge: NudgeState; rand: () => number; out: Frame
}
export interface StepIn {
  shape: Shape; mood: Mood; size: number
  /** Dampens body motion to 20% and drops particles (reduced motion). */
  reduced?: boolean
  /** Show the thinking dots at any size (larger, wider-spaced when small); reduced motion still drops them. false: never. */
  dots?: boolean
  /** Gentle talk bob (the app's `speaking`). */
  talk?: boolean
  /** Wiggle (waiting) or shake (error) nudge; the caller sets it while the Bot needs the owner and its chat is not open. */
  nudge?: boolean
  /** Draw the ring variant: the frame also carries the inner path. */
  outline?: boolean
  /** Pointer gaze, -1..1 per axis (see gazeFrom), and its weight 0..1 (fades to 0 about 2s after the pointer stops). */
  gx?: number; gy?: number; gw?: number
}

export function createSim(seed = 1, rand: () => number = Math.random): Sim {
  seed = Number(seed) || 1
  const f = (n: number) => new Array<number>(n).fill(0)
  return {
    seed, t: 0, moodT: 0, mood: null, shape: null, N: 0,
    spx: new Float64Array(SPK.length), spv: new Float64Array(SPK.length), spi: new Uint8Array(SPK.length),
    cur: null, vel: null, tgt: null,
    bph: seed * 1.3, wph: seed * 2.1, rph: 0, sacT: 0.3 + (seed % 5) * 0.2, sx: 0, sy: 0,
    blT: 1 + (seed % 7) * 0.45, blP: -1, blDur: 0.12, dbl: false, bo: 1,
    eyeKey: new Float64Array(14).fill(NaN), fxWas: false, bodyStale: true, wobWas: false, talkT: 0, nudge: newNudge(), rand,
    out: { bodyD: '', bodyChanged: true, eyeL: '', eyeR: '', eyesChanged: true, tf: '', exTf: '', exO: 0, tintOp: 0, fxChanged: true, dots: f(12), zs: f(10), sparks: f(24) },
  }
}

/** Stable small integer for a Bot id (the seed prop). */
export function seedFromId(id: string | undefined): number {
  let h = 5381
  for (let i = 0; i < (id ?? '').length; i++) h = (Math.imul(h, 33) + id!.charCodeAt(i)) | 0
  return (Math.abs(h) % 997) + 1
}

/** Pointer offset from the character's centre (px) to a gaze vector with magnitude up to 1: saturates smoothly with distance, scaled by the box width. */
export function gazeFrom(dx: number, dy: number, width: number): { x: number; y: number } {
  const pd = Math.sqrt(dx * dx + dy * dy)
  if (!(pd > 0.5) || !isFinite(pd)) return { x: 0, y: 0 }
  const mag = clamp((pd / (pd + width * 0.25 + 20)) * 1.25, 0, 1)
  return { x: (dx / pd) * mag, y: (dy / pd) * mag }
}
/** Weight of the pointer gaze given the pointer's age in seconds. */
export const gazeWeight = (age: number): number => clamp((2.4 - age) / 0.8, 0, 1)

function sp(S: Sim, k: number, tg: number, w: number, z: number, dt: number): number {
  const X = S.spx, V = S.spv
  if (!S.spi[k]) { S.spi[k] = 1; X[k] = tg; V[k] = 0; return tg }
  const n = Math.max(1, Math.ceil(dt / SUB)), h = dt / n
  for (let j = 0; j < n; j++) { V[k] += (w * w * (tg - X[k]) - 2 * z * w * V[k]) * h; X[k] += V[k] * h }
  return X[k]
}

const hp = { y: 0, s: 0 }
const f2 = (v: number) => Math.round(v * 100) / 100

/** Advance the sim by dt seconds (callers cap dt) and fill `S.out`. Pure given `S.rand`. */
export function step(S: Sim, I: StepIn, dt: number): Frame {
  const shape: Shape = known(I.shape) ? I.shape : 'squircle', mood: Mood = MOODS[I.mood] ? I.mood : 'idle'
  const size = I.size > 0 ? I.size : 48, lod = lodFor(size)
  const T = getTables(LOD_N[lod], LOD_EN[lod]), P = LOD_P[lod], N = T.N
  const MD = MOODS[mood], out = S.out
  const reduced = !!I.reduced, M = reduced ? 0.2 : 1
  if (S.N !== N) { S.N = N; S.cur = S.vel = S.tgt = null } // size crossed a detail tier: resample, no morph
  if (mood !== S.mood) { S.mood = mood; S.moodT = 0 }
  S.t += dt; S.moodT += dt
  const t = S.t, seed = S.seed, tl = t + seed * 0.61, ph = (seed * 2.39996) % TAU

  // body radii spring toward the shape target
  let tgt: Float64Array
  if (shape === 'blob') tgt = buildRadii(T, 'blob', t, S.tgt && S.shape === 'blob' ? S.tgt : undefined)
  else { tgt = T.radii.get(shape) ?? (T.radii.set(shape, buildRadii(T, shape, 0)), T.radii.get(shape)!) }
  S.tgt = tgt
  S.shape = shape
  let moving = shape === 'blob'
  if (!S.cur || !S.vel) { S.cur = Float64Array.from(tgt); S.vel = new Float64Array(N); S.bodyStale = true }
  else {
    const cur = S.cur, vel = S.vel, n = Math.max(1, Math.ceil(dt / SUB)), h = dt / n, w0 = 9, z0 = 0.9
    let err = 0
    for (let i = 0; i < N; i++) err = Math.max(err, Math.abs(tgt[i] - cur[i]), Math.abs(vel[i]) * 0.1)
    if (err > 0.01) {
      moving = true
      for (let j = 0; j < n; j++) for (let i = 0; i < N; i++) { vel[i] += (w0 * w0 * (tgt[i] - cur[i]) - 2 * z0 * w0 * vel[i]) * h; cur[i] += vel[i] * h }
    } else if (vel[0] !== 0 || cur[0] !== tgt[0]) { for (let i = 0; i < N; i++) { cur[i] = tgt[i]; vel[i] = 0 } }
  }
  const so = SHAPE_OFFSET[shape]
  const cy = sp(S, SI.cy, so.cy, 9, 0.9, dt), eyo = sp(S, SI.eyo, so.ey, 9, 0.9, dt)

  // eye parameters spring toward the mood recipe
  const E: Record<string, number> = {}
  for (let k = 0; k < EK.length; k++) E[EK[k]] = sp(S, SI[('e_' + EK[k]) as (typeof SPK)[number]], MD[EK[k]], 17, 0.62, dt)
  const sqb = sp(S, SI.sqb, MD.sq, 10, 0.5, dt) * M
  const byb = sp(S, SI.byb, MD.by, 9, 0.8, dt) * M
  const rotb = sp(S, SI.rotb, MD.rot, 9, 0.6, dt) * M
  const brS = sp(S, SI.br, MD.br, 6, 1, dt), brfS = sp(S, SI.brf, MD.brf, 6, 1, dt)
  const wobS = Math.max(0, sp(S, SI.wob, MD.wob, 8, 1, dt)) * M
  const wfS = sp(S, SI.wf, MD.wf, 8, 1, dt)
  const ringS = Math.max(0, sp(S, SI.ring, MD.ring, 8, 1, dt)) * M
  const fxOk = lod > 0 && !reduced
  const dotsS = clamp(sp(S, SI.dots, I.dots !== false && (fxOk || (I.dots && !reduced)) ? MD.dots : 0, 10, 1, dt), 0, 1)
  const zzS = clamp(sp(S, SI.zz, fxOk ? MD.zz : 0, 10, 1, dt), 0, 1)
  const sparkS = clamp(sp(S, SI.spark, fxOk ? MD.spark : 0, 10, 1, dt), 0, 1)
  const errS = clamp(sp(S, SI.err, MD.err, 10, 1, dt), 0, 1)

  // gaze: pointer (weighted) or saccades
  const gw = clamp(I.gw ?? 0, 0, 1), pgx = I.gx ?? 0, pgy = I.gy ?? 0
  S.sacT -= dt
  if (S.sacT <= 0) {
    if (mood === 'watching') { // scanning: a look to one side, a pause, then the other
      S.sacT = 0.7 + S.rand() * 0.9
      S.sx = (S.sx > 0 ? -1 : 1) * (0.6 + 0.4 * S.rand()); S.sy = (S.rand() - 0.5) * 0.35
    } else {
      S.sacT = 0.8 + S.rand() * 1.7
      const ang = S.rand() * TAU, rr = Math.sqrt(S.rand())
      S.sx = Math.cos(ang) * rr; S.sy = Math.sin(ang) * rr * 0.8
    }
  }
  const wp = clamp(MD.trk, 0, 1) * gw
  const gx = sp(S, SI.gx, lerp(S.sx * MD.sac, pgx, wp), 26, 0.8, dt)
  const gy = sp(S, SI.gy, lerp(S.sy * MD.sac, pgy, wp), 26, 0.8, dt)
  const lean = sp(S, SI.lean, pgx * wp * 3.5, 12, 0.8, dt)

  // procedural body motion (transform only)
  let dx = 0, dy = 0, rot = 0, sqp = 0, uni = 1, q: number, tt: number, u: number, env = 0, dtt = 9
  S.bph += TAU * brfS * dt
  const br = Math.sin(S.bph + ph)
  uni *= 1 + 0.025 * brS * br; sqp -= 0.012 * brS * br; dy -= 1.5 * brS * br
  switch (mood) {
    case 'idle':
      rot += 1.6 * Math.sin(TAU * 0.11 * tl + ph); dx += 1.5 * Math.sin(TAU * 0.07 * tl + ph * 2)
      break
    case 'happy':
      hop(mod(tl, 1.2) / 1.2, 20, hp); dy += hp.y; sqp += hp.s; rot += 3 * Math.sin((TAU * tl) / 1.2)
      break
    case 'thinking':
      rot += 1.5 * Math.sin(TAU * 0.3 * tl + ph); dy += 1.2 * Math.sin(TAU * 0.4 * tl)
      break
    case 'working':
      q = mod(tl * 1.6, 1)
      sqp += 0.06 * Math.sin(TAU * q) + 0.022 * Math.sin(2 * TAU * q)
      dy -= 3 * Math.sin(TAU * q); rot += 2.5 * Math.sin(TAU * q + 1.2); dx += 2 * Math.sin(TAU * q + 0.6)
      break
    case 'watching':
      rot += 1 * Math.sin(TAU * 0.09 * tl + ph)
      break
    case 'notice': // once, on arriving: a small stretch up; after that only the eyes and the lean below
      u = S.moodT / 0.5
      if (u < 1) { q = Math.sin(Math.PI * u); sqp -= 0.075 * q; dy -= 3 * q }
      break
    case 'waiting':
      break // calm: the nudge below is its only motion
    case 'surprised':
      tt = mod(S.moodT, 3.6)
      if (tt < 1.1) { hop(tt / 1.1, 14, hp); dy += hp.y; sqp += hp.s * 0.6 }
      break
    case 'sad':
      dy += 1.2 * Math.sin(TAU * 0.12 * tl); rot += 1.2 * Math.sin(TAU * 0.09 * tl + ph)
      break
    case 'error':
      break // still: the shake below is its only motion
    case 'sleepy':
      rot += 1 * Math.sin(TAU * 0.05 * tl + ph); dy += 2 * Math.sin(TAU * 0.07 * tl)
      break
    case 'done':
      dtt = mod(tl, 2.5)
      if (dtt < 1.5) {
        u = dtt / 1.5; hop(u, 34, hp); dy += hp.y; sqp += hp.s
        if (M === 1 && u > 0.14 && u < 0.64) { q = (u - 0.14) / 0.5; rot += 360 * ease(q) }
      }
      break
    case 'love': {
      q = mod(tl / 1.1, 1)
      const b1 = q < 0.18 ? Math.sin((q / 0.18) * Math.PI) : 0, b2 = q > 0.24 && q < 0.44 ? Math.sin(((q - 0.24) / 0.2) * Math.PI) : 0
      uni *= 1 + 0.075 * b1 + 0.055 * b2; sqp -= 0.02 * (b1 + b2)
      break
    }
  }
  // nudge burst (see nudgeTick): waiting wiggles +-6 deg with a settling overshoot, error shakes +-4px; reduced motion pulses scale 0.96 -> 1 instead
  nudgeTick(S.nudge, !!I.nudge, mood, dt)
  let pulse = 1
  if (S.nudge.burstT >= 0) {
    const nu = S.nudge.burstT / S.nudge.dur, a = S.nudge.amp, e = 1 - nu
    if (reduced) pulse = 1 - 0.04 * Math.sin(Math.PI * nu)
    else if (mood === 'waiting') rot += (6 * Math.sin(2 * TAU * nu) * e) / M
    else { env = e * a; dx += (env * 4 * Math.sin(TAU * 22 * t)) / M }
  }
  // talking: a small rhythmic bob on top of idle (the eyes bounce with it below)
  let talkB = 0
  if (I.talk) { S.talkT += dt; talkB = Math.sin(TAU * 3.1 * S.talkT) * 0.5 + 0.5 * Math.sin(TAU * 4.7 * S.talkT + 1); dy -= 1.6 * talkB; sqp += 0.012 * talkB } else S.talkT = 0
  q = mood === 'notice' ? 1.6 : 1
  rot += lean * q; dx += lean * 0.4 * q
  dx *= M; dy *= M; rot *= M; sqp *= M; uni = (1 + (uni - 1) * M) * pulse
  sqp = sp(S, SI.sqp, sqp, 34, 0.7, dt)
  const sqT = clamp(sqb + sqp, -0.3, 0.35)
  const sx = (1 + sqT) * uni, sy = (1 - 0.9 * sqT) * uni
  const dyF = dy + byb + (1 - sy) * 70
  out.tf = 'translate(' + rnd(dx, P) + ' ' + rnd(dyF + cy, P) + ') rotate(' + rnd(rot + rotb, P) + ') scale(' + rnd(sx, 1000) + ' ' + rnd(sy, 1000) + ')'

  // radial wobble layered on the radii; imperceptible wobble (under ~0.3px) is skipped so the body path only changes while morphing
  S.wph += dt * wfS; S.rph += dt * TAU * 2.6
  const px = size / 240
  const wobA = lod === 0 || wobS * px < 0.3 ? 0 : wobS, ringA = lod === 0 || ringS * px < 0.3 ? 0 : ringS
  const wobOn = wobA > 0.001 || ringA > 0.01
  out.bodyChanged = moving || wobOn || S.wobWas || S.bodyStale
  if (out.bodyChanged) {
    const w1 = S.wph * 1.7, cur = S.cur!, R = new Float64Array(N)
    for (let i = 0; i < N; i++) {
      let r = cur[i]
      if (wobOn) {
        const th = T.TH[i]
        r += wobA * (0.5 * Math.sin(2 * th + w1 + ph) + 0.3 * Math.sin(3 * th - 1.3 * w1 + ph * 2) + 0.2 * Math.sin(5 * th + 0.8 * w1))
        if (ringA > 0.01) r += ringA * Math.sin(6 * th - S.rph)
      }
      R[i] = r
    }
    const rim = size >= 96 ? 7 : 7 + (96 - size) * 0.09
    out.bodyD = bodyPath(T, R, 0, P) + (I.outline ? bodyPath(T, R, rim, P) : '')
  }
  S.wobWas = wobOn; S.bodyStale = false

  // blink
  if (S.blP >= 0) {
    S.blP += dt
    const k2 = S.blP / S.blDur
    if (k2 >= 1) { S.blP = -1; S.bo = 1; if (S.dbl) { S.dbl = false; S.blT = 0.1 } }
    else { const kk = k2 < 0.4 ? k2 / 0.4 : 1 - (k2 - 0.4) / 0.6; S.bo = 1 - 0.92 * kk * kk * (3 - 2 * kk) }
  } else {
    S.bo = 1
    if (MD.bl > 0) {
      S.blT -= dt
      if (S.blT <= 0) { S.blP = 0; S.blDur = MD.bd; S.dbl = S.rand() < 0.2; S.blT = (2 + S.rand() * 3) * MD.bl }
    }
  }

  // eyes (rebuilt only when an input moved past ~0.03 units)
  const boost = clamp(1 + ((56 - size) / 56) * 0.5, 1, 1.45)
  const ew = Math.max(2, E.w * boost), eh = E.h * boost, gap = E.gap * (1 + (boost - 1) * 0.5)
  const ls = LOOK_SCALE[shape], lookX = clamp(E.lx + gx * 10 * ls, -14 * ls, 14 * ls), lookY = clamp(E.ly + gy * 7.5 * ls, -11 * ls, 11 * ls)
  const ey = E.y + eyo + lookY + talkB * 1.8 * M
  const arC = clamp(E.ar, 0, 1.3), heC = clamp(E.he, 0, 1)
  const open = 1 - (1 - S.bo) * (1 - clamp(E.ar, 0, 1)) * (1 - heC)
  const heff = Math.max(1.6, eh * open)
  const rd = clamp(E.rd, 0, 1), dr = Math.max(0, E.dr), lo = Math.max(0, E.lo), dr2 = dr + Math.max(0, E.dr2)
  const key = S.eyeKey, nk = [ew, heff, gap, lookX, ey, rd, E.sl, dr, dr2, lo, arC, heC]
  let changed = false
  for (let i = 0; i < nk.length; i++) if (!(Math.abs(nk[i] - key[i]) < (i === 1 ? 0.04 : 0.03))) { changed = true; break }
  out.eyesChanged = changed
  if (changed) {
    for (let i = 0; i < nk.length; i++) key[i] = nk[i]
    out.eyeL = eyePath(T, -gap / 2 + lookX, ey, ew, heff, rd, E.sl, dr, lo, arC, heC, 1, P)
    out.eyeR = eyePath(T, gap / 2 + lookX, ey, ew, heff, rd, E.sl, dr2, lo, arC, heC, -1, P)
  }

  // particles: thinking dots, sleepy z, done sparkles
  const fxOn = dotsS > 0.002 || zzS > 0.002 || sparkS > 0.002
  out.fxChanged = fxOn || S.fxWas
  S.fxWas = fxOn
  if (out.fxChanged) {
    const D = out.dots
    for (let i = 0; i < 3; i++) {
      const kd = Math.max(0, Math.sin((TAU * t) / 1.5 - i * 1.0))
      const dk = I.dots ? Math.max(1, 60 / size) : 1 // forced dots: ~2px across at any size
      D[i * 4] = f2((-20 + 20 * i) * dk); D[i * 4 + 1] = f2(-102 - 6 * kd - (dk - 1) * 4); D[i * 4 + 2] = f2((5 + 2.5 * kd) * dk); D[i * 4 + 3] = f2(dotsS * (0.35 + 0.65 * kd))
    }
    const Z = out.zs
    for (let i = 0; i < 2; i++) {
      const pz = mod(t / 3.4 + i * 0.5, 1), zx = 58 + 18 * pz + 4 * Math.sin(pz * 7), zy = -52 - 52 * pz
      Z[i * 5] = f2(zx); Z[i * 5 + 1] = f2(zy); Z[i * 5 + 2] = f2(16 + 16 * pz); Z[i * 5 + 3] = f2(zzS * Math.pow(Math.sin(pz * Math.PI), 1.2)); Z[i * 5 + 4] = -12
    }
    const spp = clamp((dtt - 0.55) / 0.95, 0, 1), SK = out.sparks
    for (let i = 0; i < 6; i++) {
      const sa = (i * TAU) / 6 + 0.5, sd = 92 + 32 * (1 - (1 - spp) * (1 - spp)), on = spp > 0 && spp < 1 ? (1 - spp) * sparkS : 0
      SK[i * 4] = f2(sd * Math.cos(sa)); SK[i * 4 + 1] = f2(sd * Math.sin(sa)); SK[i * 4 + 2] = f2((i % 2 ? 4 : 5.5) * Math.pow(1 - spp, 0.7) + 0.8); SK[i * 4 + 3] = f2(on)
    }
  }

  // error exclamation: overshoot pop-in, bob, shake in sync with the jitter bursts
  const exS = sp(S, SI.exs, MD.err, 16, 0.4, dt), exSc = Math.max(0.001, exS)
  out.exTf = 'translate(' + f2(60 + env * 1.5 * Math.sin(TAU * 22 * tl) * M) + ' ' + f2(-92 + 2.5 * Math.sin(TAU * 1.4 * t) * M) + ') rotate(' + f2(env * 9 * Math.sin(TAU * 19 * tl) * M) + ') scale(' + f2(exSc) + ')'
  out.exO = f2(clamp(errS * 1.6, 0, 1))
  out.tintOp = f2(0.1 * errS * (0.65 + 0.35 * Math.sin(TAU * 1.1 * t)))
  return out
}

/** Eye extents (min/max x,y in body units) for tests; same inputs as the frame's eye paths. */
export function eyeBounds(pts: Float64Array): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9
  for (let i = 0; i < pts.length; i += 2) { minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]); minY = Math.min(minY, pts[i + 1]); maxY = Math.max(maxY, pts[i + 1]) }
  return { minX, maxX, minY, maxY }
}
