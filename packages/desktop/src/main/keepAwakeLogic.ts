/** Hold the blocker while the setting is on and any Bot run is in progress. Pure. */
export const wantAwake = (keepAwake: boolean, runs: number): boolean => keepAwake && runs > 0

/** Starts/stops the blocker only on a change of want. */
export function makeAwakeHold(start: () => number, stop: (id: number) => void): (want: boolean) => void {
  let id: number | undefined
  return (want) => {
    if (want && id === undefined) id = start()
    else if (!want && id !== undefined) { stop(id); id = undefined }
  }
}
