import type { CardModel, CardSpec } from '@boathouse/protocol'

// Server-built CardModel for meetings.card. Read-only: the desktop buttons (Open notes, Open, Stop) are client-side Mac actions, so actions and rows stay empty.
// A live clock can't tick here, so the duration shows only once endedAt is set. Malformed data gives undefined (never throws).

const LABEL: Record<string, string> = { live: 'Recording', processing: 'Writing notes…', ended: 'Ended', failed: 'Failed' }

/** Same format as the desktop clock(): 725000 -> "12:05"; an hour or more -> "1:02:05". */
const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0'), ss = String(s % 60).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`
}

export const meetingsCards: Record<string, CardSpec> = {
  'meetings.card': {
    model(data): CardModel | undefined {
      try {
        const d = data as { title?: unknown; state?: unknown; startedAt?: unknown; endedAt?: unknown; hasThem?: unknown }
        if (!d || typeof d !== 'object' || typeof d.title !== 'string' || typeof d.state !== 'string' || typeof d.startedAt !== 'number') return undefined
        const who = d.hasThem ? 'Me + Them' : 'Me'
        const dur = typeof d.endedAt === 'number' ? `${clock(d.endedAt - d.startedAt)} · ` : ''
        return { title: d.title, chip: LABEL[d.state] ?? d.state, lines: [dur + who], rows: [], actions: [] }
      } catch { return undefined }
    },
  },
}
