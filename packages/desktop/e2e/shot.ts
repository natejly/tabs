import { join } from 'node:path'

/** Screenshot output dir. Default is untracked test-results/screenshots; UPDATE_SCREENSHOTS=1 writes the tracked e2e/artifacts. */
const ROOT = process.env.UPDATE_SCREENSHOTS
  ? join(import.meta.dirname, 'artifacts')
  : join(import.meta.dirname, '..', 'test-results', 'screenshots')

export const shotPath = (...rel: string[]) => join(ROOT, ...rel)
