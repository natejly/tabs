/** A routine's prompt for reading: drops the sentences that name a tool or an argument (`routine_report`, `notify false`, `box_run`), which are instructions to the model, not the routine. Falls back to the full text if nothing else is left. */
export function plainRoutineText(prompt: string): string {
  const keep = prompt.split(/(?<=[.!?])\s+/).filter((s) => !/\b[a-z]+(?:_[a-z0-9]+)+\b|\bnotify (?:true|false)\b/.test(s))
  const out = keep.join(' ').trim()
  return out || prompt
}
