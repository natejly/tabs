import { powerSaveBlocker } from 'electron'
import { makeAwakeHold, wantAwake } from './keepAwakeLogic'
import { onStateChange, state } from './state'

/** Keeps macOS from suspending the app while a run is active (state.runs is fed by the events stream). Coding sessions count through their `task` rows (state.busyTasks). */
export function startKeepAwake(): void {
  const hold = makeAwakeHold(() => powerSaveBlocker.start('prevent-app-suspension'), (id) => powerSaveBlocker.stop(id))
  const sync = () => hold(wantAwake(state.keepAwake, state.runs.size, state.busyTasks.size))
  onStateChange(sync)
  sync()
}
