/**
 * One spoken turn's transcription, started while the owner is still talking:
 *  - `progress`: rolling partial of the audio so far (one at a time), feeding the end-of-turn guess;
 *  - `quiet`: a speculative transcript at the first short silence, so the final one is usually already back when the hold ends;
 *  - `final`: that speculative text if no speech resumed since, else a fresh transcription of everything.
 */
export type SttKind = 'partial' | 'spec' | 'final'
export interface TurnSttOpts {
  run(pcm: Float32Array, kind: SttKind): Promise<string>
  onText?(text: string, kind: SttKind): void
  /** Most rolling partials one call may send (cost cap; a partial re-sends all the audio so far). */
  maxPartials?: number
}
export function createTurnStt(o: TurnSttOpts) {
  let latest: string | undefined, inflight = false, spec: { len: number; p: Promise<string> } | null = null, gen = 0, partials = 0, stopped = false
  const cap = o.maxPartials ?? 150
  return {
    /** Newest transcript text of this turn (partial or speculative), if any has come back. */
    get text(): string | undefined { return latest },
    progress(pcm: Float32Array): void {
      if (inflight || stopped || partials >= cap) return
      partials++
      inflight = true
      const g = gen
      o.run(pcm, 'partial').then((t) => { if (g === gen && t.trim()) { latest = t; o.onText?.(t, 'partial') } }, () => {}).finally(() => { inflight = false })
    },
    quiet(pcm: Float32Array): void {
      if (stopped) return
      const g = gen
      const p = o.run(pcm, 'spec')
      spec = { len: pcm.length, p }
      p.then((t) => { if (g === gen && spec?.p === p && t.trim()) { latest = t; o.onText?.(t, 'spec') } }, () => {})
    },
    async final(pcm: Float32Array, quietLen: number | null): Promise<string> {
      const s = spec
      gen++; spec = null; latest = undefined
      if (s && quietLen === s.len) { try { return await s.p } catch { /* fall through to a fresh one */ } }
      return o.run(pcm, 'final')
    },
    reset(): void { gen++; spec = null; latest = undefined },
    /** The call is over (End, window hidden): no more partials or speculation. A final already asked for still completes. */
    stop(): void { stopped = true; gen++; spec = null; latest = undefined },
  }
}
