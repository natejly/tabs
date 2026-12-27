import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { AccountError, asTabs, commandAs, findAccount, type Account } from './account.js'

const PASSWD = 'root:x:0:0:root:/root:/bin/bash\ntabs:x:990:985::/home/tabs:/usr/sbin/nologin\nevil:x:0:0::/:/bin/sh\nhalf:x::::\n'
const tabs = findAccount('tabs', PASSWD)
/** Stands in for the server's account, so the runs below need no root. */
const me: Account = { name: 'me', uid: process.getuid!(), gid: process.getgid!(), home: os.homedir() }
const sh = (script: string, o: Parameters<typeof asTabs>[2] = {}) => asTabs('/bin/sh', ['-c', script], { account: me, ...o })

test('the account is found by name, and root under another name is refused', () => {
  assert.deepEqual(tabs, { name: 'tabs', uid: 990, gid: 985, home: '/home/tabs' })
  assert.throws(() => findAccount('evil', PASSWD), /root under another name/)
  assert.throws(() => findAccount('nobody-here', PASSWD), /no account/)
  assert.throws(() => findAccount('half', PASSWD), /no account/)
})

test('as root, the program starts with the account and none of root\'s rights', () => {
  const c = commandAs(tabs, '/usr/bin/mv', ['a', 'b'], 0)
  assert.equal(c.file, '/usr/bin/setpriv')
  const own = c.args.indexOf('--')
  for (const f of ['--clear-groups', '--no-new-privs', '--inh-caps=-all', '--bounding-set=-all']) assert.ok(c.args.indexOf(f) >= 0 && c.args.indexOf(f) < own, f)
  assert.equal(c.args[c.args.indexOf('--reuid') + 1], '990')
  assert.equal(c.args[c.args.indexOf('--regid') + 1], '985')
  assert.deepEqual(c.args.slice(own + 1), ['/usr/bin/mv', 'a', 'b'])
})

test('the account itself needs no help, and anyone else is told to use sudo', () => {
  assert.deepEqual(commandAs(tabs, '/usr/bin/mv', ['a'], 990), { file: '/usr/bin/mv', args: ['a'] })
  assert.throws(() => commandAs(tabs, '/usr/bin/mv', [], 1000), /sudo/)
  assert.throws(() => commandAs(tabs, 'mv', [], 0), /in full/)
})

test('it gets a clean environment, its own home, / as folder, and the input', async () => {
  process.env.SECRET_OF_ROOT = 'x'
  try {
    const r = await sh('env; pwd; cat', { env: { EXTRA: '1' }, input: 'typed' })
    assert.doesNotMatch(r.stdout, /SECRET_OF_ROOT/)
    assert.match(r.stdout, new RegExp(`^HOME=${os.homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'))
    assert.match(r.stdout, /^EXTRA=1$/m)
    assert.match(r.stdout, /^\/\ntyped$/m)
  } finally { delete process.env.SECRET_OF_ROOT }
})

test('a program that fails rejects with its code and what it said', async () => {
  await assert.rejects(sh('echo out; echo "no such thing" >&2; exit 3'), (e: AccountError) => {
    assert.equal(e.code, 3)
    assert.equal(e.stdout, 'out\n')
    assert.match(e.message, /sh ended with 3: no such thing/)
    return true
  })
  await assert.rejects(asTabs('/no/such/program', [], { account: me }), /did not start/)
})

/** A file for a process id, removed with its process after `run`. */
async function withPid(run: (file: string, pid: () => number) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-account-')), file = path.join(dir, 'pid')
  const pid = () => Number(fs.readFileSync(file, 'utf8'))
  try { await run(file, pid) } finally {
    try { process.kill(pid(), 'SIGKILL') } catch { /* gone, as it should be */ }
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
const goneSoon = async (pid: number) => {
  for (let i = 0; i < 100; i++) { try { process.kill(pid, 0) } catch { return true } await new Promise((r) => setTimeout(r, 50)) }
  return false
}

test('a program that hangs is ended with everything it started', async () => {
  await withPid(async (file, pid) => {
    await assert.rejects(sh(`sleep 60 & echo $! > ${file}; wait`, { timeoutMs: 300 }), /did not finish/)
    assert.ok(await goneSoon(pid()), 'its child is gone too')
  })
  await withPid(async (file, pid) => {
    await assert.rejects(sh(`(trap '' TERM; exec sleep 60) >/dev/null 2>&1 & echo $! > ${file}; wait`, { timeoutMs: 300 }), /did not finish/)
    assert.ok(await goneSoon(pid()), 'also one that ignores the first signal and writes nothing here')
  })
})

test('a process that made a session of its own and holds the output does not keep us waiting', async () => {
  const leave = (file: string) => `"${process.execPath}" -e 'const c = require("child_process").spawn("sleep", ["60"], { detached: true, stdio: "inherit" }); require("fs").writeFileSync("${file}", String(c.pid)); c.unref()'`
  await withPid(async (file) => {
    const at = Date.now()
    assert.deepEqual(await sh(`${leave(file)}; echo done`), { stdout: 'done\n', stderr: '' })
    assert.ok(Date.now() - at < 30_000, 'the program ended, so this did')
  })
  await withPid(async (file) => {
    const at = Date.now()
    await assert.rejects(sh(`${leave(file)}; sleep 60`, { timeoutMs: 1000 }), /did not finish in 1 s/)
    assert.ok(Date.now() - at < 30_000, 'the time limit holds')
  })
})

test('all output arrives, also a lot of it', async () => {
  assert.equal((await sh('head -c 5000000 /dev/zero; printf end')).stdout.length, 5_000_003)
})

test('output past the limit ends the program', async () => {
  await assert.rejects(sh('yes', { maxBytes: 1000 }), /wrote more than 1000 bytes/)
})
