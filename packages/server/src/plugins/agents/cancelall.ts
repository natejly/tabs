export { CANCEL_ALL, cancelAllTyped } from '../../feel.js'

/** The model's heads-up after the stop (undefined when nothing was running). */
export const cancelNotice = (ids: string[]): { preface: string } | undefined =>
  ids.length ? { preface: `<notice>The owner asked to cancel everything. Boathouse already stopped ${ids.length} running worker(s) (${ids.join(', ')}) and dropped their queued follow-ups; do not restart them. Confirm briefly.</notice>` } : undefined
