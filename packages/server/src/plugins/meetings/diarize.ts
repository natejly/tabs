import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'
import { meetingPrefs } from './prefs.js'
import { segments, speakers } from './store.js'

/** Whether to label speakers on the `them` track. */
export const diarizeOn = (ctx: Ctx): boolean => meetingPrefs(ctx).diarize

const N = 512, BANDS = 24, THRESH = 0.25, MIN_MS = 1000

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2
      const xr = re[q]! * c - im[q]! * s, xi = re[q]! * s + im[q]! * c
      re[q] = re[p]! - xr; im[q] = im[p]! - xi; re[p] = re[p]! + xr; im[p] = im[p]! + xi
    }
  }
}

// Band edges over bins 1..256, geometric but at least one bin wide.
const EDGES = (() => {
  const e = [1]
  for (let k = 1; k <= BANDS; k++) e.push(Math.max(e[k - 1]! + 1, Math.round(257 ** (k / BANDS))))
  return e
})()

const unit = (v: number[]): number[] => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n) }
const centered = (v: number[]): number[] => { const m = v.reduce((a, b) => a + b, 0) / v.length; return v.map((x) => x - m) }

/** 48 numbers: per-band mean and std of log energy over 32 ms frames (hop 16 ms), each half mean-centered (drops loudness), L2-normalized.
 * ponytail: a spectral heuristic, similar voices can merge; upgrade path = a real speaker-embedding model behind the same `print: number[]`. */
export function voiceprint(samples: Float32Array | Int16Array, sampleRate: number): number[] {
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1
  const frame = Math.min(N, Math.round(sampleRate * 0.032)), hop = Math.round(sampleRate * 0.016)
  const logs: number[][] = []
  const re = new Float64Array(N), im = new Float64Array(N)
  for (let s = 0; s + frame <= samples.length; s += hop) {
    re.fill(0); im.fill(0)
    let e = 0
    for (let i = 0; i < frame; i++) { const x = samples[s + i]! * scale; re[i] = x * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1))); e += x * x }
    if (e / frame < 1e-7) continue // silence says nothing about the voice
    fft(re, im)
    logs.push(Array.from({ length: BANDS }, (_, b) => { let p = 0; for (let k = EDGES[b]!; k < EDGES[b + 1]!; k++) p += re[k]! ** 2 + im[k]! ** 2; return Math.log(p / (EDGES[b + 1]! - EDGES[b]!) + 1e-12) }))
  }
  if (!logs.length) return new Array<number>(2 * BANDS).fill(0)
  const mean = Array.from({ length: BANDS }, (_, b) => logs.reduce((a, l) => a + l[b]!, 0) / logs.length)
  const std = mean.map((m, b) => Math.sqrt(logs.reduce((a, l) => a + (l[b]! - m) ** 2, 0) / logs.length))
  return unit([...centered(mean), ...centered(std)])
}

export const cosineDist = (a: number[], b: number[]): number => {
  let d = 0, x = 0, y = 0
  for (let i = 0; i < a.length; i++) { d += a[i]! * b[i]!; x += a[i]! ** 2; y += b[i]! ** 2 }
  return x && y ? 1 - d / Math.sqrt(x * y) : 1
}

/** Sample rate and where the PCM starts. ffmpeg often puts a LIST chunk before `data`, so walk the chunks; a damaged header means 16 kHz at byte 44. */
const wavInfo = (wav: Buffer): { rate: number; off: number } => {
  let rate = 16000, off = 44
  if (wav.length >= 12 && wav.toString('ascii', 0, 4) === 'RIFF') {
    for (let p = 12; p + 8 <= wav.length;) {
      const id = wav.toString('ascii', p, p + 4), size = wav.readUInt32LE(p + 4)
      if (id === 'fmt ' && p + 16 <= wav.length) rate = wav.readUInt32LE(p + 12) || 16000
      if (id === 'data') { off = p + 8; break }
      p += 8 + size + (size & 1)
    }
  }
  return { rate, off }
}
export const wavRate = (wav: Buffer): number => wavInfo(wav).rate
export function sliceWav(wav: Buffer, t0ms: number, t1ms: number): Int16Array {
  const { rate, off } = wavInfo(wav)
  const total = Math.max(0, (wav.length - off) >> 1)
  const a = Math.min(total, Math.max(0, Math.floor((t0ms * rate) / 1000))), b = Math.min(total, Math.max(a, Math.floor((t1ms * rate) / 1000)))
  const out = new Int16Array(b - a)
  for (let i = 0; i < out.length; i++) out[i] = wav.readInt16LE(off + (a + i) * 2)
  return out
}

type State = { spk: Map<string, { p: number[]; n: number }>; last?: string }
// ponytail: in memory; after a server restart mid-meeting a returning speaker is matched from storage again and counted once more in `meetings`.
const live = new Map<string, State>()
const stateOf = (id: string): State => live.get(id) ?? live.set(id, { spk: new Map() }).get(id)!
/** Forget a meeting's in-memory speakers (on end or delete). Stored voiceprints are cross-meeting; deleting a meeting purges the ones nothing else uses (purgeSpeakers). */
export const clearSpeakers = (meetingId: string): void => { live.delete(meetingId) }
/** Voiceprints no segment of any remaining meeting uses (and no live recording matches against) are deleted: a deleted meeting or Bot must not leave its speakers behind. Call after the segments are removed. */
export function purgeSpeakers(ctx: Ctx, ids: Iterable<string>): void {
  const want = new Set(ids)
  if (!want.size) return
  for (const s of segments(ctx).list()) if (s.speaker) want.delete(s.speaker)
  for (const st of live.values()) for (const id of st.spk.keys()) want.delete(id)
  for (const id of want) speakers(ctx).del(id)
}
const hasPrevSpeaker = (meetingId: string): boolean => !!live.get(meetingId)?.last

/** Speaker id per print, in order. A null print (a turn too short to measure) takes the previous turn's speaker. */
export function assignSpeakers(ctx: Ctx, meetingId: string, prints: (number[] | null)[]): string[] {
  const st = stateOf(meetingId), db = speakers(ctx)
  const nearest = (cands: [string, number[]][], p: number[]) => cands.map(([id, v]) => [id, cosineDist(v, p)] as const).sort((a, b) => a[1] - b[1])[0]
  return prints.map((p) => {
    if (!p || !p.some(Boolean)) return st.last ?? '' // nothing measurable (zero-length or silent turn): never mint a speaker for it
    let id: string
    const inMeeting = nearest([...st.spk].map(([k, v]) => [k, v.p]), p)
    if (inMeeting && inMeeting[1] < THRESH) id = inMeeting[0]
    else {
      const stored = nearest(db.list().filter((r) => !st.spk.has(r.id)).map((r): [string, number[]] => [r.id, r.print]), p)
      if (stored && stored[1] < THRESH) {
        id = stored[0]
        const row = db.get(id)!
        st.spk.set(id, { p: row.print, n: Math.max(1, row.meetings) })
        db.put({ ...row, meetings: row.meetings + 1, updatedAt: Date.now() }) // first appearance in this meeting
      } else {
        id = `spk_${uid()}`
        st.spk.set(id, { p, n: 0 })
        db.put({ id, name: `Speaker ${st.spk.size}`, print: p, meetings: 1, updatedAt: Date.now() })
      }
    }
    const cur = st.spk.get(id)!
    cur.p = cur.p.map((x, k) => (x * cur.n + p[k]!) / (cur.n + 1))
    cur.n++
    const row = db.get(id)
    if (row) db.put({ ...row, print: cur.p, updatedAt: Date.now() })
    st.last = id
    return id
  })
}

/** Turns of a `them` chunk, each with its speaker and its time shifted to the meeting clock. */
export function diarizeChunk(ctx: Ctx, m: { id: string }, r: { turns: { t0: number; t1: number; text: string }[]; wav: Buffer }, chunkT0: number): { t0: number; t1: number; text: string; speaker: string }[] {
  const rate = wavRate(r.wav)
  let seen = hasPrevSpeaker(m.id)
  const prints = r.turns.map((t) => {
    const short = t.t1 - t.t0 < MIN_MS && seen
    seen = true
    return short ? null : voiceprint(sliceWav(r.wav, t.t0, t.t1), rate)
  })
  const ids = assignSpeakers(ctx, m.id, prints)
  return r.turns.map((t, i) => ({ t0: chunkT0 + t.t0, t1: chunkT0 + t.t1, text: t.text, speaker: ids[i]! }))
}
