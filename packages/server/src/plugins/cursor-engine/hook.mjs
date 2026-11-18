// The command Cursor runs as a preToolUse / beforeShellExecution hook (see hooks.ts). It asks Boathouse, over a private unix socket, whether this tool call may run, and prints Cursor's answer.
// Fail closed: anything unexpected (no socket, a bad reply, a closed connection) is a deny with exit code 2. Plain ESM, no Boathouse imports.
import net from 'node:net'

const [sock, token] = process.argv.slice(2)
const deny = (m) => { process.stdout.write(JSON.stringify({ permission: 'deny', user_message: m, agent_message: m })); process.exit(2) }
let raw = ''
process.stdin.setEncoding('utf8')
for await (const c of process.stdin) { raw += c; if (raw.length > 4_000_000) deny('The request was too large for Boathouse to review, so it was blocked') }
let payload
try { payload = JSON.parse(raw) } catch { deny('Boathouse could not read the request, so it was blocked') }
const c = net.createConnection(sock)
let buf = ''
c.on('connect', () => c.write(JSON.stringify({ token, payload }) + '\n'))
c.on('data', (d) => {
  buf += d
  const i = buf.indexOf('\n')
  if (i < 0) return
  let r
  try { r = JSON.parse(buf.slice(0, i)) } catch { return deny('Boathouse sent an unreadable answer, so this was blocked') }
  if (r && r.permission === 'allow') { process.stdout.write(JSON.stringify({ permission: 'allow' })); process.exit(0) }
  deny(typeof r?.user_message === 'string' && r.user_message ? r.user_message : 'Boathouse did not allow this')
})
c.on('error', () => deny('Boathouse could not be reached, so this was blocked'))
c.on('close', () => deny('Boathouse closed the connection before it answered, so this was blocked'))
