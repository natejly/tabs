// The renderer's one adapter for the `audio-capture` slot. Today it reads GET /api/meetings/setup; when the server serves
// /api/capabilities, only the setup -> (providers, resolved) mapping here changes.
import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { CaptureProviderId, MeetingSetup, SckFrame } from '@boathouse/protocol'

export type Pick = 'auto' | CaptureProviderId
/** What this device can do that the server cannot know. */
export interface Local { sck: boolean; deviceChosen: boolean }
export interface ProviderRow { id: CaptureProviderId; label: string; available: boolean; reason?: string }

/** Providers with a renderer implementation. `loopback` and `pipewire` are declared by the server but never started. */
const BUILT: ReadonlySet<CaptureProviderId> = new Set(['sck', 'device', 'mic'])
const KNOWN_CLIENTS = ['darwin', 'win32', 'linux']

const FALLBACK: Record<CaptureProviderId, string> = { sck: 'System audio', loopback: 'System loopback', pipewire: 'PipeWire', device: 'Virtual audio device', mic: 'Microphone only' }

/** Each provider as the Start dialog shows it: server availability AND this device's own probe. */
export function providerRows(setup: MeetingSetup | null, local: Local, client: string): ProviderRow[] {
  const info = new Map((setup?.providers ?? []).map((p) => [p.id, p]))
  return (['sck', 'loopback', 'pipewire', 'device', 'mic'] as const).map((id) => {
    const p = info.get(id)
    const label = p?.label ?? FALLBACK[id]
    const row = (available: boolean, reason?: string): ProviderRow => ({ id, label, available, ...(available ? {} : { reason }) })
    if (id === 'mic') return row(true)
    if (!BUILT.has(id)) return row(false, p?.reason ?? 'Not built yet')
    if (!p) return row(false, 'Not offered by this server')
    if (p.platforms && !p.platforms.includes(client)) return row(false, p.reason ?? 'Not supported on this computer')
    if (!p.available) return row(false, p.reason ?? 'Unavailable')
    if (id === 'sck' && !local.sck) return row(false, p.reason ?? 'The macOS audio helper is not ready')
    if (id === 'device' && !local.deviceChosen) return row(false, `Pick a system audio device in ${SETTINGS_PATHS.meetings}`)
    return row(true)
  })
}

/** Auto: OS-native (sck) -> chosen device -> mic. Web or an unknown client always gets mic. */
export function autoProvider(rows: ProviderRow[], client: string): CaptureProviderId {
  if (!KNOWN_CLIENTS.includes(client)) return 'mic'
  const ok = (id: CaptureProviderId) => rows.find((r) => r.id === id)?.available
  return ok('sck') ? 'sck' : ok('device') ? 'device' : 'mic'
}

/** The provider to run. An explicit pick is honoured or it throws; there is no silent fallback. */
export function resolveProvider(setup: MeetingSetup | null, pick: Pick, local: Local, client: string): CaptureProviderId {
  const rows = providerRows(setup, local, client)
  if (pick === 'auto') return autoProvider(rows, client)
  const r = rows.find((x) => x.id === pick)!
  if (!r.available) throw new Error(`${r.label} is not available: ${r.reason ?? 'unavailable'}`)
  return pick
}

// ---- implementations (browser only) ----
export interface Source { stream: MediaStream; stop(): Promise<void> }
// Chromium on macOS uses the system AEC; server-side dedup is the backstop.
export const micStream = (deviceId?: string, o: { withSystem?: boolean } = {}) =>
  navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: true, noiseSuppression: true, ...(o.withSystem ? { autoGainControl: false } : {}) } })

/** PCM s16le mono frames from the macOS helper -> one MediaStream track via AudioContext, frames scheduled back to back. */
async function startSck(onLost?: () => void): Promise<Source> {
  const sck = window.desktop.meetings?.sck
  if (!sck) throw new Error('System audio capture is not available in this app')
  const ctx = new AudioContext()
  const dest = ctx.createMediaStreamDestination()
  let at = 0
  const offFrame = sck.onFrame((f: SckFrame) => {
    const s16 = new Int16Array(f.pcm)
    const buf = ctx.createBuffer(1, s16.length, f.sampleRate)
    const ch = buf.getChannelData(0)
    for (let i = 0; i < s16.length; i++) ch[i] = s16[i]! / 32768
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(dest)
    at = Math.max(at, ctx.currentTime + 0.05)
    src.start(at)
    at += buf.duration
  })
  const offError = sck.onError(() => onLost?.()) // the helper died mid-meeting: the page says the other side is missing
  try { await sck.start() } catch (e) { offFrame(); offError(); void ctx.close(); throw e }
  return { stream: dest.stream, stop: async () => { offFrame(); offError(); try { await sck.stop() } finally { await ctx.close().catch(() => {}) } } }
}

async function startDevice(deviceId?: string, onLost?: () => void): Promise<Source> {
  if (!deviceId) throw new Error(`Pick a system audio device in ${SETTINGS_PATHS.meetings}`)
  // Raw capture: processing would treat the other side's voice as noise.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  stream.getTracks().forEach((t) => t.addEventListener('ended', () => onLost?.())) // device unplugged
  return { stream, stop: async () => stream.getTracks().forEach((t) => t.stop()) }
}

/** id -> start. `mic` is the "Me" track, never a system source. */
export const systemSources: Record<CaptureProviderId, (deviceId?: string, onLost?: () => void) => Promise<Source>> = {
  sck: (_d, onLost) => startSck(onLost),
  device: startDevice,
  mic: async () => { throw new Error('The microphone is not a system source') },
  loopback: async () => { throw new Error('Not built yet') },
  pipewire: async () => { throw new Error('Not built yet') },
}

export async function audioInputs(): Promise<{ id: string; label: string }[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Audio input ${i + 1}` }))
  } catch { return [] }
}

/** `process.platform` equivalent from navigator.platform; 'web' when not running in the desktop app. */
export function clientPlatform(nav: { platform?: string } = navigator, desktop = typeof window !== 'undefined' && !!window.desktop): string {
  if (!desktop) return 'web'
  const p = nav.platform ?? ''
  return /mac/i.test(p) ? 'darwin' : /win/i.test(p) ? 'win32' : /linux/i.test(p) ? 'linux' : 'web'
}
