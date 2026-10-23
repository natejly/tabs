import { CONTEXT_PRESETS, type ContextOverride, type ContextPresetId, type ResolvedContext, type ToolSearchMode } from '@boathouse/protocol'

export type NumKey = Exclude<keyof ResolvedContext, 'toolSearch' | 'compaction' | 'contextIndex' | 'retrieveExcerpts'>
const tok = (n: number) => (n === 0 ? 'None' : n >= 1000 ? `${n / 1000}k tokens` : `${n} tokens`)
const chars = (n: number) => `${n / 1000}k characters`
const lines = (n: number) => `${n} lines`
const times = (n: number) => (n === 0 ? 'None' : `${n} exchange${n === 1 ? '' : 's'}`)
const uses = (n: number) => `${n} tool uses`

/** Every number is picked from a fixed list (never typed); each value sits inside the server's min/max. */
export const FIELDS: { key: NumKey; label: string; hint: string; choices: number[]; fmt(n: number): string }[] = [
  { key: 'ownWakeLines', label: 'Own memory at wake', hint: 'Lines of the Bot\'s own memory it sees at the start of each turn.', choices: [16, 32, 64, 96, 128, 200, 400], fmt: lines },
  { key: 'sharedWakeLines', label: 'Shared memory at wake', hint: 'Lines of what every Bot knows about you.', choices: [8, 12, 24, 48, 64, 100, 200], fmt: lines },
  { key: 'filesInlineTokens', label: 'Files shown inline', hint: 'Budget for Bot files pasted into the prompt. Bigger files are read on demand.', choices: [0, 2000, 5000, 10000, 20000, 50000, 100000], fmt: tok },
  { key: 'spillChars', label: 'Long tool output', hint: 'Tool results longer than this are shortened; the Bot can read the rest.', choices: [5000, 10000, 25000, 60000, 120000], fmt: chars },
  { key: 'clearTrigger', label: 'Clear old tool results at', hint: 'Anthropic only. Once the prompt passes this size, old tool results are dropped.', choices: [30000, 60000, 120000, 200000, 400000], fmt: tok },
  { key: 'clearKeep', label: 'Keep latest', hint: 'Anthropic only. Tool uses that always stay.', choices: [2, 3, 6, 12, 24], fmt: uses },
  { key: 'clearAtLeast', label: 'Clear at least', hint: 'Anthropic only. Each clearing frees at least this much, so it does not run every turn.', choices: [5000, 10000, 20000, 30000, 60000], fmt: tok },
  { key: 'heartbeatExchanges', label: 'Heartbeat memory', hint: 'Past exchanges a heartbeat check remembers.', choices: [0, 1, 2, 4, 8, 12], fmt: times },
]

export const TOOL_SEARCH_LABELS: Record<ToolSearchMode, string> = {
  auto: 'Automatic',
  native: 'Provider native (Anthropic)',
  local: 'Local search (OpenAI, Fireworks)',
  off: 'Off, send every tool',
}

export const PRESET_LABELS: Record<ContextPresetId, string> = { lean: 'Lean', balanced: 'Balanced', generous: 'Generous' }

/** The index switch is not part of a preset: picking a preset keeps it. */
const sameAs = (a: ResolvedContext, b: ResolvedContext) => (Object.keys(b) as (keyof ResolvedContext)[]).every((k) => k === 'contextIndex' || k === 'retrieveExcerpts' || a[k] === b[k])
/** The preset these values equal, or 'custom'. */
export const presetOf = (v: ResolvedContext): ContextPresetId | 'custom' =>
  (Object.keys(CONTEXT_PRESETS) as ContextPresetId[]).find((p) => sameAs(v, CONTEXT_PRESETS[p])) ?? 'custom'

/** Choices for a field, plus the current value when it is not one of them (set through the API). */
export const choicesFor = (f: (typeof FIELDS)[number], cur: number): number[] => (f.choices.includes(cur) ? f.choices : [...f.choices, cur].sort((a, b) => a - b))

/** Only the fields that differ from the global values: a Bot's overrides. */
export function overrideOf(v: ResolvedContext, global: ResolvedContext): ContextOverride {
  return Object.fromEntries((Object.keys(v) as (keyof ResolvedContext)[]).filter((k) => v[k] !== global[k]).map((k) => [k, v[k]])) as ContextOverride
}
