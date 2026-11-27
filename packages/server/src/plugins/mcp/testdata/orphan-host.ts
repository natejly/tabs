// Starts a stdio server through ProcTransport, prints its pid, then idles: the orphan test kills this process with SIGKILL and checks the server dies anyway.
import { stdioTransport } from '../stdio.js'

const [dataRoot, fixture, ...args] = process.argv.slice(2)
const ctx = { cfg: { dataRoot, port: 0 }, audit: { log() {} } } as never
const t = stdioTransport(ctx, 'orphan', { command: process.execPath, args: [fixture!, ...args], env: {}, folders: [{ path: process.env.GRANT!, write: false }], unsandboxed: process.env.UNSANDBOXED === '1' })
await t.start()
console.log(`PID ${t.pid}`)
setInterval(() => {}, 1000)
