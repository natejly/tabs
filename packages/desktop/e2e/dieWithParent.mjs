// Preloaded into every throwaway e2e server (`node --import <this> --import tsx src/main.ts`): exit when the process that started us is gone.
// A finally block cannot cover a Playwright worker that is SIGKILLed or abandoned on a fixture timeout (the orphaned servers of 2026-11-07).
// BOATHOUSE_E2E_CLEANUP names the run's temp root (made by the spawner, for this run only): removed on the way out, as the skipped finally would have.
import { rmSync } from 'node:fs'
const parent = process.ppid
setInterval(() => {
  let alive = process.ppid === parent
  if (alive) try { process.kill(parent, 0) } catch (e) { alive = e?.code === 'EPERM' }
  if (!alive) { if (process.env.BOATHOUSE_E2E_CLEANUP) rmSync(process.env.BOATHOUSE_E2E_CLEANUP, { recursive: true, force: true }); process.exit(0) }
}, 1000).unref()
