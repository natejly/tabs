export interface SegmenterOpts {
  sampleRate: number
  threshold?: number
  /** Silence that ends the turn: a number, or asked every frame (the adaptive hold). */
  silenceMs?: number | ((i: { tailDrop: boolean }) => number)
  /** A shorter silence that fires `onQuiet` once (start transcribing; speech may still resume). */
  quietMs?: number
  /** While speech continues, `onProgress` gets the audio so far this often (rolling partial transcripts). */
  progressMs?: number
  minSpeechMs?: number
  prerollMs?: number
  maxUtteranceMs?: number
  onLevel?(rms: number): void
  onSpeechStart?(): void
  onQuiet?(pcm: Float32Array, i: { tailDrop: boolean }): void
  /** Silence after speech broke: the speculative turn for this utterance is stale. */
  onResume?(): void
  onProgress?(pcm: Float32Array): void
  onUtterance(pcm: Float32Array, ms: number, i: UtteranceInfo): void
  onDiscard?(): void
}

export interface UtteranceInfo {
  /** How long before now the last speech ended (the silence the hold waited through). */
  endedAgoMs: number
  /** Samples in the audio handed to `onQuiet` if no speech resumed since, else null: that speculative transcript still holds. */
  quietLen: number | null
}

const rms = (f: Float32Array): number => {
  let s = 0
  for (let i = 0; i < f.length; i++) s += f[i]! * f[i]!
  return f.length ? Math.sqrt(s / f.length) : 0
}

/** Energy VAD with preroll, hangover and hysteresis. Time comes from sample counts only. */
export function createSegmenter(o: SegmenterOpts) {
  const on = o.threshold ?? 0.015
  const off = on * 0.6
  const ms = (n: number) => (n * 1000) / o.sampleRate
  const silenceOpt = o.silenceMs ?? 700, minSpeechMs = o.minSpeechMs ?? 250
  const prerollMs = o.prerollMs ?? 300, maxMs = o.maxUtteranceMs ?? 30000
  let pre: Float32Array[] = [], preN = 0
  let buf: Float32Array[] | null = null
  let speechN = 0, silentN = 0
  let rec: { l: number; n: number }[] = []
  let quietLen: number | null = null, progressN = 0

  const concat = (frames: Float32Array[]) => {
    const pcm = new Float32Array(frames.reduce((a, f) => a + f.length, 0))
    let at = 0
    for (const f of frames) { pcm.set(f, at); at += f.length }
    return pcm
  }
  // Did the voice fall away at the end? Last 200 ms of voiced audio against the turn's voiced average.
  const tailDropNow = (): boolean => {
    let end = rec.length
    while (end > 0 && rec[end - 1]!.l < off) end--
    const voiced = rec.filter((r) => r.l >= off)
    if (!end || voiced.length < 3) return false
    let n = 0, sum = 0
    for (let i = end - 1; i >= 0 && ms(n) < 200; i--) { sum += rec[i]!.l * rec[i]!.n; n += rec[i]!.n }
    const all = voiced.reduce((a, r) => a + r.l * r.n, 0) / voiced.reduce((a, r) => a + r.n, 0)
    return all > 0 && sum / n < all * 0.5
  }
  const clear = () => { buf = null; speechN = silentN = 0; rec = []; quietLen = null; progressN = 0 }

  const finish = () => {
    const frames = buf!, voicedMs = ms(speechN - silentN), info = { endedAgoMs: ms(silentN), quietLen }
    clear()
    if (voicedMs < minSpeechMs) return o.onDiscard?.()
    const pcm = concat(frames)
    o.onUtterance(pcm, ms(pcm.length), info)
  }

  return {
    push(frame: Float32Array): void {
      const level = rms(frame)
      o.onLevel?.(level)
      if (!buf) {
        if (level < on) {
          pre.push(frame); preN += frame.length
          while (pre.length > 1 && ms(preN - pre[0]!.length) >= prerollMs) preN -= pre.shift()!.length
          return
        }
        buf = [...pre, frame]; pre = []; preN = 0
        speechN = frame.length; silentN = 0; rec = [{ l: level, n: frame.length }]; quietLen = null; progressN = 0
        o.onSpeechStart?.()
      } else {
        buf.push(frame); speechN += frame.length; rec.push({ l: level, n: frame.length })
        if (level >= off) { if (silentN > 0) o.onResume?.(); silentN = 0; quietLen = null } else silentN += frame.length
      }
      if (silentN === 0 && o.onProgress && ms(speechN - progressN) >= (o.progressMs ?? 1500)) { progressN = speechN; o.onProgress(concat(buf)) }
      if (o.quietMs && quietLen === null && silentN > 0 && ms(silentN) >= o.quietMs && ms(speechN - silentN) >= minSpeechMs) {
        const pcm = concat(buf); quietLen = pcm.length
        o.onQuiet?.(pcm, { tailDrop: tailDropNow() })
      }
      const hold = typeof silenceOpt === 'function' ? silenceOpt({ tailDrop: silentN > 0 && tailDropNow() }) : silenceOpt
      if ((silentN > 0 && ms(silentN) >= hold) || ms(speechN) >= maxMs) finish()
    },
    reset(): void { pre = []; preN = 0; clear() },
  }
}
