export { CANCEL_ALL, cancelAllTyped } from '../../gateapi.js'

/** The model's heads-up after the stop (undefined when nothing was running). */
export const cancelNotice = (ids: string[]): { preface: string; tell: true } | undefined =>
  ids.length ? { preface: `<notice>The owner asked to cancel everything. Tabs already stopped ${ids.length} running worker(s) (${ids.join(', ')}) and dropped their queued follow-ups; do not restart them. Confirm briefly.</notice>`, tell: true } : undefined
