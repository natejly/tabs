import type { CodeEvent } from '@boathouse/protocol'

/** Rewind: a `rewind` event voids the rows logged after the rewound-to turn ended (`after`) and before the event itself. They stay in the transcript, dimmed. */
export type Void = [after: number, at: number]
export interface Point { turn: number; seq: number; conversation: boolean; files?: boolean }

export const rewoundRanges = (events: CodeEvent[]): Void[] => events.flatMap((e) => (e.kind === 'rewind' ? [[e.after, e.seq] as Void] : []))
export const isRewound = (seq: number, ranges: Void[]): boolean => ranges.some(([a, b]) => seq > a && seq < b)

/** Consecutive items grouped by whether they were rewound, in order. */
export function runsOf<T extends { seq: number }>(items: T[], ranges: Void[]): { rewound: boolean; items: T[] }[] {
  const out: { rewound: boolean; items: T[] }[] = []
  for (const it of items) {
    const rewound = ranges.length > 0 && isRewound(it.seq, ranges)
    const last = out[out.length - 1]
    if (last && last.rewound === rewound) last.items.push(it)
    else out.push({ rewound, items: [it] })
  }
  return out
}

/** The rewind point a turn divider (a `turn` row at `seq`) sits on: the first point that ended at or after it. */
export const pointFor = (seq: number, points: Point[]): Point | undefined => [...points].sort((a, b) => a.seq - b.seq).find((p) => p.seq >= seq)

/** The rewind point just before an owner message at `seq`: the latest turn that ended before it ("Edit from here"). Turn 0 (seq 0) is the start, so the first message has one too. */
export const pointBefore = (seq: number, points: Point[]): Point | undefined => [...points].sort((a, b) => b.seq - a.seq).find((p) => p.seq < seq)
