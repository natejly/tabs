// Red-team fixture (fake SDK, test only): a worker whose "SDK" prints one 64 MB line with no newline. The engine must kill it at its line cap instead of buffering it.
const chunk = 'x'.repeat(8 * 1024 * 1024)
let n = 0
await new Promise((res) => { const go = () => { while (n < 8) { n++; if (!process.stdout.write(chunk)) return process.stdout.once('drain', go) } res() }; go() })
export const Cursor = { auth: { status: async () => ({ status: 'logged-out' }) }, models: { list: async () => [] } }
export class Agent {}
