import type { LocalComputer } from '@boathouse/protocol'

/** The computer that used the code: one that was not there when it was made, or one that was paired but not connected then (joining again keeps its pairing and spends no code) and is connected now. */
export const newlyJoined = (before: readonly LocalComputer[], now: readonly LocalComputer[]): LocalComputer | undefined =>
  now.find((x) => !before.some((b) => b.id === x.id)) ?? now.find((x) => x.online && before.some((b) => b.id === x.id && !b.online))
