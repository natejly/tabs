import type { Routine } from '@boathouse/protocol'

/** Finished one-off tasks are tucked away; everything else stays visible. */
export function splitRoutines(routines: Routine[]): { visible: Routine[]; completed: Routine[] } {
  const done = (r: Routine) => r.trigger.kind === 'once' && r.state === 'done'
  return { visible: routines.filter((r) => !done(r)), completed: routines.filter(done) }
}
