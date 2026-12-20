// Pure part of audioService.ts (no electron import, so tests can load it).
export interface Metric { pid: number; type: string; serviceName?: string }
export const AUDIO_SERVICE = 'audio.mojom.AudioService'

/** The audio service utility among the process metrics, if one is running. */
export const findAudioService = (metrics: readonly Metric[]): Metric | undefined => metrics.find((m) => m.type === 'Utility' && m.serviceName === AUDIO_SERVICE)
