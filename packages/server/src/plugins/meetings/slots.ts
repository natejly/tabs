import type { CaptureProviderId, CaptureProviderInfo } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { resolveKey } from '../../providers/keys.js'
import { openAiTranscriber, type Transcriber } from './transcriber.js'

/**
 * THE ONE server-side adapter for capability slots, written without ctx.slots (a parallel branch is building it).
 * Mirrors /Users/natejly/Desktop/personal-agent/app/.claude/worktrees/build/docs/superpowers/specs/2026-10-22-capability-slots-design.md
 * ('audio-capture' and 'transcriber').
 * Once ctx.slots exists, change only this file: replace getTranscriber() with ctx.slots.get('transcriber'), and
 * captureSetup() with the GET /api/capabilities resolution of the 'audio-capture' slot. setTranscriber() then goes (tests register a fake provider).
 */

const overrides = new WeakMap<Ctx, Transcriber | undefined>()
/** Test seam: pin (or with undefined, clear) the transcriber for one ctx. */
export const setTranscriber = (ctx: Ctx, t: Transcriber | undefined): void => void (t ? overrides.set(ctx, t) : overrides.delete(ctx))

export function getTranscriber(ctx: Ctx): Transcriber | undefined {
  const o = overrides.get(ctx)
  if (o) return o
  const k = resolveKey(ctx, 'openai')
  return k ? openAiTranscriber(k.key) : undefined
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
