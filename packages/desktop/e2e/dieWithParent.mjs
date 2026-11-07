// Preloaded into every throwaway e2e server (`node --import <this> --import tsx src/main.ts`): exit when the process that started us is gone.
// A finally block cannot cover a Playwright worker that is SIGKILLed or abandoned on a fixture timeout (the orphaned servers of 2026-11-07).
const parent = process.ppid
setInterval(() => {
  let alive = process.ppid === parent
  if (alive) try { process.kill(parent, 0) } catch (e) { alive = e?.code === 'EPERM' }
  if (!alive) process.exit(0)
}, 1000).unref()
