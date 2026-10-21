/**
 * One spoken turn's transcription, started while the owner is still talking:
 *  - `progress`: rolling partial of the audio so far (one at a time), feeding the end-of-turn guess;
 *  - `quiet`: a speculative transcript at the first short silence, so the final one is usually already back when the hold ends;
 *  - `final`: that speculative text if no speech resumed since, else a fresh transcription of everything.
 */
export interface TurnSttOpts { run(pcm: Float32Array, partial: boolean): Promise<string> }
export function createTurnStt(o: TurnSttOpts) {
  let latest: string | undefined, inflight = false, spec: { len: number; p: Promise<string> } | null = null, gen = 0
  return {
    /** Newest transcript text of this turn (partial or speculative), if any has come back. */
    get text(): string | undefined { return latest },
    progress(pcm: Float32Array): void {
      if (inflight) return
      inflight = true
      const g = gen
      o.run(pcm, true).then((t) => { if (g === gen && t.trim()) latest = t }, () => {}).finally(() => { inflight = false })
    },
    quiet(pcm: Float32Array): void {
      const g = gen
      const p = o.run(pcm, false)
      spec = { len: pcm.length, p }
      p.then((t) => { if (g === gen && spec?.p === p && t.trim()) latest = t }, () => {})
    },
    async final(pcm: Float32Array, quietLen: number | null): Promise<string> {
      const s = spec
      gen++; spec = null; latest = undefined
      if (s && quietLen === s.len) { try { return await s.p } catch { /* fall through to a fresh one */ } }
      return o.run(pcm, false)
    },
    reset(): void { gen++; spec = null; latest = undefined },
  }
}
