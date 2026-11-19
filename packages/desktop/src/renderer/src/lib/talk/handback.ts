/** Hold a hand-back while the owner is talking or a turn is in flight. Speak it once there is a pause. */
export function queueHandback(gate: { speaking: boolean; busy: boolean; playing: boolean }, held: string[], text: string): { held: string[]; say: string[] } {
  const next = text.trim() ? [...held, text.trim()] : [...held]
  if (gate.speaking || gate.busy || gate.playing || !next.length) return { held: next, say: [] }
  return { held: [], say: next }
}
