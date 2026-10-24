/**
 * Barge-in while our own voice plays. Time comes from the frame lengths fed in, never a clock, so it tests with fake audio.
 *  - the first `echoMs` of every playback are ignored (our speaker leaking into the mic before echo cancellation settles);
 *  - speech louder than `level` ducks the audio at once (one frame, ~64 ms: the owner hears us get out of the way);
 *  - speech that lasts `confirmMs` cuts it (two 64 ms mic frames, under 200 ms); a short spike that ends first restores the volume.
 */
export interface BargeOpts {
  level?: number
  echoMs?: number
  confirmMs?: number
  /** Quiet this long ends a spike. */
  spikeEndMs?: number
  duck(): void
  restore(): void
  cut(): void
}
export function createBargeIn(o: BargeOpts) {
  const level = o.level ?? 0.04, echoMs = o.echoMs ?? 150, confirmMs = o.confirmMs ?? 120, spikeEndMs = o.spikeEndMs ?? 150
  let playing = false, sincePlay = 0, ducked = false, voiced = 0, quiet = 0, cutDone = false
  const settle = () => { if (ducked && !cutDone) o.restore(); ducked = false; voiced = quiet = 0 }
  return {
    /** A chunk of our speech started playing (every chunk resets the echo window). */
    playbackStarted(): void { playing = true; sincePlay = 0; cutDone = false; settle() },
    playbackStopped(): void { playing = false; settle() },
    /** One mic frame (`rms`, `ms` long). Returns true on the frame that cuts the audio. */
    frame(rms: number, ms: number): boolean {
      if (!playing || cutDone) return false
      sincePlay += ms
      if (sincePlay <= echoMs) return false
      if (rms >= level) {
        quiet = 0; voiced += ms
        if (!ducked) { ducked = true; o.duck() }
        if (voiced >= confirmMs) { cutDone = true; o.cut(); return true }
      } else if (ducked) {
        quiet += ms
        if (quiet >= spikeEndMs) settle()
      }
      return false
    },
    get ducked(): boolean { return ducked },
  }
}
