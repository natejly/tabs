// The command Cursor runs as a preToolUse / beforeShellExecution hook (see hooks.ts). It asks Boathouse, over a private unix socket, whether this tool call may run, and prints Cursor's answer.
// Fail closed: anything unexpected (no socket, the wrong socket, a server that cannot prove it holds the token, a bad reply, a closed connection) is a deny with exit code 2.
// The token is never sent: both sides prove they know it with HMACs over fresh nonces. Plain ESM, no Boathouse imports.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'

const [sock, token, ino] = process.argv.slice(2)
const deny = (m) => { process.stdout.write(JSON.stringify({ permission: 'deny', user_message: m, agent_message: m })); process.exit(2) }
const mac = (...parts) => createHmac('sha256', token).update(parts.join('\n')).digest('hex')
const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
try {
  const st = fs.lstatSync(sock)
  if (!st.isSocket() || st.uid !== process.getuid() || String(st.ino) !== ino) deny('The Boathouse socket is not the one it created, so this was blocked')
} catch { deny('Boathouse could not be reached, so this was blocked') }
let raw = ''
process.stdin.setEncoding('utf8')
for await (const c of process.stdin) { raw += c; if (raw.length > 4_000_000) deny('The request was too large for Boathouse to review, so it was blocked') }
let payload
try { payload = JSON.parse(raw) } catch { deny('Boathouse could not read the request, so it was blocked') }
const cn = randomBytes(16).toString('hex')
const c = net.createConnection(sock)
let buf = ''
let step = 0
let sn = ''
const body = JSON.stringify(payload)
c.on('connect', () => c.write(JSON.stringify({ cn }) + '\n'))
c.on('data', (d) => {
  buf += d
  for (let i; (i = buf.indexOf('\n')) >= 0;) {
    const line = buf.slice(0, i)
    buf = buf.slice(i + 1)
    let r
    try { r = JSON.parse(line) } catch { return deny('Boathouse sent an unreadable answer, so this was blocked') }
    if (step === 0) {
      if (typeof r.sn !== 'string' || !same(r.proof, mac('s', cn, r.sn))) return deny('Whatever answered is not Boathouse, so this was blocked')
      sn = r.sn
      step = 1
      c.write(JSON.stringify({ proof: mac('c', cn, sn, body), payload }) + '\n')
    } else {
      if ((r.permission !== 'allow' && r.permission !== 'deny') || !same(r.proof, mac('r', cn, sn, r.permission))) return deny('Boathouse sent an answer it could not prove, so this was blocked')
      if (r.permission === 'allow') { process.stdout.write(JSON.stringify({ permission: 'allow' })); process.exit(0) }
      return deny(typeof r.user_message === 'string' && r.user_message ? r.user_message : 'Boathouse did not allow this')
    }
  }
})
c.on('error', () => deny('Boathouse could not be reached, so this was blocked'))
c.on('close', () => deny('Boathouse closed the connection before it answered, so this was blocked'))
