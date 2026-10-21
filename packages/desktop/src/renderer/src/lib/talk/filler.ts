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
export function fillerFor(toolName: string, _input?: unknown): string {
  if (READ_ONLY_MEMORY.test(toolName)) return 'Checking my memory'
  return BY_PREFIX.find(([p]) => toolName.startsWith(p))?.[1] ?? 'Working on that'
}

/** Allows one filler per `minGapMs` so the Bot doesn't chatter on every tool call. */
export function createFillerGate(minGapMs = 4000, now: () => number = Date.now) {
  let last = -Infinity
  return { allow(): boolean { const t = now(); if (t - last < minGapMs) return false; last = t; return true } }
}
