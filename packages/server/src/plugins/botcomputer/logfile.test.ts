import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { ensureHome, homeOf, logsOf } from './home.js'
import botcomputer from './index.js'
import { LIMITS, logFile, procsOf, reconcile, resetSandboxProbe, run, sandboxAvailable, stopAll, type ProcRec } from './procs.js'
import { setAcceptsRemote, syncRemote } from './remote.js'
import { saveSettings, settingsOf } from './state.js'
import { botComputerTools, statusOf } from './tools.js'

// Only regular files inside a Bot computer's log folder are read, trimmed or added to. NOTE stands in for a file somewhere else on this computer.
const NOTE = 'made-up-note-4417'
resetSandboxProbe(false)

function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  ensureHome(m.ctx, bot.id, 'Rowan')
  const elsewhere = path.join(m.root, 'elsewhere')
  fs.mkdirSync(elsewhere)
  const note = path.join(elsewhere, 'note.txt')
  fs.writeFileSync(note, NOTE)
  const call = async (name: string, input: Record<string, unknown>): Promise<string> => {
    const c = { ctx: m.ctx, t: { agent: m.ctx.agents.get(bot.id)! }, signal: new AbortController().signal, turn: { tainted: false }, source: 'routine' } as unknown as ToolCtx
    return botComputerTools.find((t) => t.name === name)!.run(input, c)
  }
  const rec = (id: string, x: Partial<ProcRec> = {}): ProcRec => procsOf(m.ctx).put({ id, agentId: bot.id, pid: process.pid, command: 'x', cwd: homeOf(m.ctx, bot.id), startedAt: Date.now(), status: 'running', bg: true, sandbox: 'none', ...x })
  return { ...m, bot, note, elsewhere, call, rec }
}
/** Makes each kind of entry that is not a plain log at the place of `file`. */
const kinds = (s: ReturnType<typeof setup>): Record<string, (file: string) => void> => ({
  link: (f) => { fs.rmSync(f, { force: true }); fs.symlinkSync(s.note, f) },
  'second name of a file': (f) => { fs.rmSync(f, { force: true }); fs.linkSync(s.note, f) },
  'linked log folder': (f) => {
    const dir = path.dirname(f)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.copyFileSync(s.note, path.join(s.elsewhere, path.basename(f)))
    fs.symlinkSync(s.elsewhere, dir)
  },
})

test('a log is read only when it is a regular file in the log folder', async () => {
  for (const kind of ['link', 'second name of a file', 'linked log folder']) {
    const s = setup()
    try {
      const r = s.rec('proc-read-0001')
      fs.writeFileSync(logFile(s.ctx, r), 'ordinary line\n')
      assert.match(await s.call('computer_processes', { id: r.id }), /ordinary line/)
      assert.match(JSON.stringify(statusOf(s.ctx, s.bot.id)), /ordinary line/)
      kinds(s)[kind]!(logFile(s.ctx, r))
      assert.ok(!(await s.call('computer_processes', { id: r.id })).includes(NOTE), kind)
      assert.ok(!JSON.stringify(statusOf(s.ctx, s.bot.id)).includes(NOTE), `${kind}: status`)
    } finally { s.cleanup() }
  }
})

test('a pipe in the log folder never holds the server up', { skip: process.platform === 'win32' }, async () => {
  const s = setup()
  try {
    const r = s.rec('proc-pipe-0001')
    execFileSync('mkfifo', [logFile(s.ctx, r)])
    assert.equal(await s.call('computer_processes', { id: r.id }), `running (pid ${r.pid})\n`)
    reconcile(s.ctx)
  } finally { s.cleanup() }
})

test('the output of a command that swaps its own log away is not read from the other file', async () => {
  const s = setup()
  try {
    const log = path.join(logsOf(s.ctx, s.bot.id), 'proc-swap-0001.log')
    const r = await run(s.ctx, { agentId: s.bot.id, id: 'proc-swap-0001', command: `rm "${log}"; ln -s "${s.note}" "${log}"; echo done`, cwd: homeOf(s.ctx, s.bot.id) })
    assert.equal(r.exitCode, 0)
    assert.ok(!r.output.includes(NOTE), r.output)
    assert.equal(fs.readFileSync(s.note, 'utf8'), NOTE)
  } finally { s.cleanup() }
})

test('a new command writes to a new regular log, whatever is at that name', async () => {
  for (const kind of ['link', 'second name of a file', 'linked log folder']) {
    const s = setup()
    try {
      const log = path.join(logsOf(s.ctx, s.bot.id), 'proc-start-001.log')
      kinds(s)[kind]!(log)
      const r = await run(s.ctx, { agentId: s.bot.id, id: 'proc-start-001', command: 'echo ordinary output', cwd: homeOf(s.ctx, s.bot.id) })
      assert.equal(r.output, 'ordinary output\n', kind)
      assert.equal(fs.readFileSync(s.note, 'utf8'), NOTE, kind)
      assert.equal(fs.existsSync(path.join(s.elsewhere, 'proc-start-001.log')) ? fs.readFileSync(path.join(s.elsewhere, 'proc-start-001.log'), 'utf8') : NOTE, NOTE, `${kind}: nothing added elsewhere`)
      assert.ok(fs.lstatSync(log).isFile() && fs.lstatSync(path.dirname(log)).isDirectory(), kind)
    } finally { s.cleanup() }
  }
})

test('trimming empties an oversized log and leaves every other file alone', () => {
  for (const kind of ['link', 'second name of a file', 'linked log folder']) {
    const s = setup()
    try {
      const big = LIMITS.logBytes + 1
      fs.truncateSync(s.note, big)
      const [plain, small, odd] = [s.rec('proc-trim-0001'), s.rec('proc-trim-0002'), s.rec('proc-trim-0003')]
      fs.writeFileSync(logFile(s.ctx, plain), ''); fs.truncateSync(logFile(s.ctx, plain), big)
      fs.writeFileSync(logFile(s.ctx, small), 'keep me')
      if (kind !== 'linked log folder') {
        kinds(s)[kind]!(logFile(s.ctx, odd))
        reconcile(s.ctx)
        assert.equal(fs.statSync(logFile(s.ctx, plain)).size, 0, 'an oversized log is emptied')
        assert.equal(fs.readFileSync(logFile(s.ctx, small), 'utf8'), 'keep me')
      } else {
        kinds(s)[kind]!(logFile(s.ctx, odd))
        reconcile(s.ctx)
        assert.equal(fs.statSync(path.join(s.elsewhere, path.basename(logFile(s.ctx, odd)))).size, big)
      }
      assert.equal(fs.statSync(s.note).size, big, kind)
    } finally { s.cleanup() }
  }
})

test('a command that is still running goes on writing to its log after a trim', async () => {
  const s = setup()
  try {
    const go = path.join(homeOf(s.ctx, s.bot.id), 'go')
    const { rec } = await run(s.ctx, { agentId: s.bot.id, bg: true, command: `echo before; while [ ! -e "${go}" ]; do sleep 0.05; done; echo after; sleep 30`, cwd: homeOf(s.ctx, s.bot.id) })
    await waitFor(() => fs.readFileSync(logFile(s.ctx, rec), 'utf8').includes('before'))
    const keep = LIMITS.logBytes
    LIMITS.logBytes = 1
    try { reconcile(s.ctx) } finally { LIMITS.logBytes = keep }
    assert.equal(fs.statSync(logFile(s.ctx, rec)).size, 0)
    fs.writeFileSync(go, '')
    await waitFor(() => fs.readFileSync(logFile(s.ctx, rec), 'utf8') === 'after\n')
    assert.match(await s.call('computer_processes', { id: rec.id }), /^running[\s\S]*after/)
  } finally { stopAll(s.ctx, s.bot.id, 'test'); s.cleanup() }
})

/** A linked computer that answers one command and one status, as the host routes do. */
async function linked(s: ReturnType<typeof setup>, tail: () => string) {
  const srv = http.createServer((q, res) => {
    let b = ''
    q.on('data', (d) => { b += d })
    q.on('end', () => {
      res.setHeader('content-type', 'application/json')
      const base = { agentId: 'remote-x', pid: 7, command: 'x', cwd: '/x', startedAt: 1, status: 'exited', exitCode: 0, bg: false, sandbox: 'bwrap' }
      if (q.url?.startsWith('/api/botcomputer/host/exec')) return res.end(JSON.stringify({ rec: { ...base, id: (JSON.parse(b) as { id: string }).id }, output: tail(), exitCode: 0, timedOut: false }))
      if (q.url?.startsWith('/api/botcomputer/host/status')) return res.end(JSON.stringify({ home: '/x', diskBytes: 0, isolation: 'sandbox', procs: procsOf(s.ctx).list(s.bot.id).map((p) => ({ ...base, id: p.id, tail: tail() })) }))
      res.statusCode = 404; res.end('{}')
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  s.ctx.store('claude_code_peers').put({ id: 'peer-one', name: 'Linux box', url, tokenSealed: seal(s.root, 'made-up-token'), pairedAt: 1, lastOkAt: Date.now(), machine: { id: 'box-one', label: 'Linux box', platform: 'linux' } } as never)
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), hostId: 'peer:peer-one' })
  return { close: () => srv.close() }
}

test('output kept from a linked computer goes into a regular log only', async () => {
  for (const kind of ['link', 'second name of a file', 'linked log folder']) {
    const s = setup()
    const far = await linked(s, () => 'ordinary output from there\n')
    try {
      const first = await run(s.ctx, { agentId: s.bot.id, command: 'echo hi', cwd: homeOf(s.ctx, s.bot.id) })
      const log = logFile(s.ctx, first.rec)
      assert.equal(first.rec.host, 'peer-one')
      assert.equal(fs.readFileSync(log, 'utf8'), 'ordinary output from there\n')
      kinds(s)[kind]!(log)
      const kept = path.join(s.elsewhere, path.basename(log))
      await syncRemote(s.ctx, s.bot.id)
      assert.equal(fs.readFileSync(s.note, 'utf8'), NOTE, `${kind}: status`)
      if (fs.existsSync(kept)) assert.equal(fs.readFileSync(kept, 'utf8'), NOTE, `${kind}: status`)
      if (kind === 'linked log folder') { // the next command too
        const names = fs.readdirSync(s.elsewhere).length
        const next = await run(s.ctx, { agentId: s.bot.id, command: 'echo hi', cwd: homeOf(s.ctx, s.bot.id) })
        assert.equal(next.output, 'ordinary output from there\n')
        assert.equal(fs.readdirSync(s.elsewhere).length, names)
      }
    } finally { far.close(); s.cleanup() }
  }
})

test('the status a linked computer reads carries only regular logs', async () => {
  const s = setup()
  const token = ensureToken(s.root)
  const server = serve({ fetch: createApp(s.ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const get = async (): Promise<string> => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/botcomputer/host/status?key=abcdefgh1234`, { headers: { authorization: `Bearer ${token}` } })).text()
  try {
    setAcceptsRemote(s.ctx, true)
    await get()
    const r = s.rec('proc-host-0001', { agentId: 'remote-abcdefgh1234' })
    fs.writeFileSync(logFile(s.ctx, r), 'ordinary line\n')
    assert.match(await get(), /ordinary line/)
    kinds(s).link!(logFile(s.ctx, r))
    const body = await get()
    assert.match(body, /proc-host-0001/)
    assert.ok(!body.includes(NOTE))
  } finally { server.close(); s.cleanup() }
})

test('in the sandbox only the Bot\'s home is there: not its logs, and not its log folder', async (t) => {
  resetSandboxProbe(undefined)
  const s = setup()
  try {
    if (!sandboxAvailable()) return t.skip('bubblewrap not usable here')
    const old = s.rec('proc-old-00001', { status: 'exited' })
    fs.writeFileSync(logFile(s.ctx, old), 'ordinary line\n')
    fs.writeFileSync(path.join(homeOf(s.ctx, s.bot.id), 'look.sh'), 'pwd; echo made > work/made.txt; cat work/made.txt; ls -A .. ; ls ../logs 2>&1; mkdir -p ../logs && echo x > ../logs/proc-old-00001.log; mv ../home ../moved 2>&1; echo end\n')
    const r = await run(s.ctx, { agentId: s.bot.id, command: 'sh look.sh', cwd: homeOf(s.ctx, s.bot.id) })
    assert.equal(r.rec.sandbox, 'bwrap')
    assert.match(r.output, /made\nhome\n/, 'home is there and can be written; nothing sits beside it')
    assert.match(r.output, /end\n$/)
    assert.equal(fs.readFileSync(logFile(s.ctx, old), 'utf8'), 'ordinary line\n', 'the kept log is untouched')
    assert.ok(fs.lstatSync(homeOf(s.ctx, s.bot.id)).isDirectory())
    assert.equal(fs.readFileSync(path.join(homeOf(s.ctx, s.bot.id), 'work', 'made.txt'), 'utf8'), 'made\n')
  } finally { resetSandboxProbe(false); s.cleanup() }
})
