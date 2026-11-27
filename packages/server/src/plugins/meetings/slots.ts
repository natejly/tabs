import type { CaptureProviderId, CaptureProviderInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { transcriberFor } from '../transcription/index.js'
import { getOpenAiKey } from '../transcription/key.js'
import type { Transcriber } from '../../slots.js'
import { CtxWeakMap } from '../../rawctx.js'

/**
 * THE ONE server-side adapter for capability slots. `transcriber` goes through ctx.slots (the transcription plugin provides
 * `openai`); `audio-capture` runs in the client, so its providers are declared here and resolved by captureSetup()
 * (the spec's "most specific wins" rule would tie sck and device on a Mac, so the order below is explicit).
 */

type Named = Transcriber & { id: string }
const overrides = new CtxWeakMap<Named | undefined>()
/** Test seam: pin (or with undefined, clear) the transcriber for one ctx. */
export const setTranscriber = (ctx: Ctx, t: Named | undefined): void => void (t ? overrides.set(ctx, t) : overrides.delete(ctx))

/** The chosen `transcriber` provider, or undefined while it is not ready (the caller says what to fix). */
export function getTranscriber(ctx: Ctx): Named | undefined {
  const o = overrides.get(ctx)
  if (o) return o
  try {
    const t = transcriberFor(ctx)
    const st = ctx.slots.status('transcriber')
    return { id: (st.state === 'ready' && st.provider) || (getOpenAiKey(ctx) ? 'openai' : 'local'), transcribe: (a, x) => t.transcribe(a, x) }
  } catch { return undefined }
}

/** What to tell the owner when transcription is not ready, from the chosen provider's own status. */
export function transcriberHint(ctx: Ctx): string {
  const st = ctx.slots.status('transcriber')
  const name = st.provider ? ctx.slots.providers('transcriber').find((p) => p.p.id === st.provider)?.p.label ?? st.provider : undefined
  const why = st.state === 'needs_connection' ? st.hint : st.state === 'error' ? st.error : undefined
  return `${name ? `Transcription: ${name} — ` : ''}${why || "Set up transcription on this app's page."}`
}

type Decl = Omit<CaptureProviderInfo, 'available' | 'reason'>
const DECLARED: Decl[] = [
  { id: 'sck', label: 'macOS system audio (ScreenCaptureKit)', platforms: ['darwin'] },
  { id: 'loopback', label: 'Windows system audio (loopback)', platforms: ['win32'] },
  { id: 'pipewire', label: 'Linux system audio (PipeWire)', platforms: ['linux'] },
  { id: 'device', label: 'Virtual audio device', platforms: ['darwin', 'win32', 'linux'] },
  { id: 'mic', label: 'Microphone only' },
]
const NOT_BUILT = new Set<CaptureProviderId>(['loopback', 'pipewire'])
const AUTO: CaptureProviderId[] = ['sck', 'loopback', 'pipewire', 'device', 'mic'] // OS-native, then a virtual device, then mic

export function captureSetup(client?: string): { providers: CaptureProviderInfo[]; resolved: CaptureProviderId } {
  const providers = DECLARED.map((d): CaptureProviderInfo => {
    if (NOT_BUILT.has(d.id)) return { ...d, available: false, reason: 'Not built yet' }
    if (d.platforms && !(client && d.platforms.includes(client))) return { ...d, available: false, reason: 'Not available on this platform' }
    return { ...d, available: true }
  })
  const resolved = AUTO.find((id) => providers.find((p) => p.id === id)!.available) ?? 'mic'
  return { providers, resolved }
}
