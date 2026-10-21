const BY_PREFIX: [string, string][] = [
  ['calendar_', 'Checking your calendar'],
  ['gmail_', 'Checking your email'],
  ['web_fetch', 'Reading that page'],
  ['web_', 'Searching the web'],
  ['file_', 'Looking at your files'],
  ['drive_', 'Looking in your Drive'],
  ['docs_', 'Working on your document'],
  ['sheets_', 'Working on your spreadsheet'],
  ['memory_', 'Making a note'],
  ['tasks_', 'Checking your tasks'],
  ['canvas_', 'Working on the canvas'],
  ['notify', 'Sending a notification'],
  ['code', 'Working on the code'],
  ['computer', 'Using the computer'],
]
const READ_ONLY_MEMORY = /^memory_(recall|zoom)$/

/** Short spoken line for a running tool, produced client-side (no model call). */
// A line may only say "checking/reading/looking" for a tool that only reads; anything that writes or sends stays generic (it may still be refused).
const READS = /^web_|_(read|list|search|events|freebusy|find|get|recall|zoom|transcript)$/
export function fillerFor(toolName: string, _input?: unknown): string {
  if (READ_ONLY_MEMORY.test(toolName)) return 'Checking my memory'
  return READS.test(toolName) ? BY_PREFIX.find(([p]) => toolName.startsWith(p))?.[1] ?? 'Working on that' : 'Working on that'
}

/** Allows one filler per `minGapMs` so the Bot doesn't chatter on every tool call. */
export function createFillerGate(minGapMs = 4000, now: () => number = Date.now) {
  let last = -Infinity
  return { allow(): boolean { const t = now(); if (t - last < minGapMs) return false; last = t; return true } }
}

export interface FillerSchedulerOpts {
  /** No audio this long after the owner's turn was sent: say something short. */
  delayMs?: number
  gapMs?: number
  now?: () => number
  after(ms: number, fn: () => void): () => void
  say(text: string): void
}
/**
 * The spoken "one sec". Armed when a turn is sent; any audio (or text about to become audio) cancels it. Names the running tool
 * when there is one, else a generic line; never invents content, never more than one per gapMs.
 */
export function createFillerScheduler(o: FillerSchedulerOpts) {
  const delay = o.delayMs ?? 1200
  const gate = createFillerGate(o.gapMs ?? 4000, o.now)
  let cancel: (() => void) | null = null, tool: string | null = null, toolInput: unknown
  const stop = () => { cancel?.(); cancel = null }
  return {
    turnSent(): void {
      stop(); tool = null
      cancel = o.after(delay, () => {
        cancel = null
        if (gate.allow()) o.say(tool ? fillerFor(tool, toolInput) : 'One sec')
      })
    },
    toolStarted(name: string, input?: unknown): void { tool = name; toolInput = input },
    /** Audio exists or is on its way (a chunk was queued, playback began), or the turn ended or was interrupted. */
    audio(): void { stop() },
  }
}
