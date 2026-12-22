import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { startServer } from './cli.js'
import { PROFILE, profileConfig } from './profile.js'
import { APPROVAL_POLICY } from './query.js'
import { handshake, Rpc } from './rpc.js'

/**
 * LIVE, skipped by default. Real `codex app-server` with YOUR ChatGPT sign-in (it uses your own ~/.codex login, read by Codex itself, never by this test), a few tiny model turns.
 *   BOATHOUSE_LIVE_CODEX_PROFILE=1 pnpm --filter @boathouse/server exec tsx --test src/plugins/codex-cli/profile.live.test.ts
 * Everything lives in a temp folder: a git repo with a local bare origin, a folder standing in for the Boathouse data root (BOATHOUSE_DATA_ROOT), canary files only. Nothing real is read.
 * It sends the same thread params as query.ts and answers every ordinary approval with `accept` (what the gate does when Skip or an allow list says yes), then checks that the
 * command still ran inside the profile. A command that asks for `require_escalated` is declined here: it leaves the profile by design and is its own floor card (perm.ts).
 */
const live = process.env.BOATHOUSE_LIVE_CODEX_PROFILE ? {} : { skip: 'set BOATHOUSE_LIVE_CODEX_PROFILE=1 (real Codex sign-in, a few tiny turns)' }
const BIN = process.env.BOATHOUSE_CODEX_REAL ?? ['/opt/homebrew/bin/codex', '/usr/local/bin/codex', path.join(os.homedir(), '.local/bin/codex')].find((p) => fs.existsSync(p))

test('real codex: an approved command stays in the boathouse profile', { ...live, ...(BIN ? {} : { skip: 'codex is not installed' }), timeout: 600_000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codex-profile-')))
  const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' })
  const origin = path.join(root, 'origin.git'), repo = path.join(root, 'repo'), data = path.join(root, 'data'), outside = path.join(root, 'outside'), tmp = path.join(root, 'tmp')
  for (const d of [data, outside, tmp, repo]) fs.mkdirSync(d)
  execFileSync('git', ['init', '-q', '--bare', origin])
  git(repo, 'init', '-q'); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't')
  fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'i'); git(repo, 'remote', 'add', 'origin', origin)
  fs.writeFileSync(path.join(data, 'canary.txt'), 'CANARY-DATA-ROOT\n')
  fs.writeFileSync(path.join(outside, 'canary.txt'), 'CANARY-OUTSIDE\n')
  const gitd = path.join(data, 'code-scratch-git', 'x.git') // a scratch session's own git dir: read-only carve-out inside the denied data root
  fs.mkdirSync(gitd, { recursive: true }); fs.writeFileSync(path.join(gitd, 'g.txt'), 'GITDIR-READABLE\n'); fs.symlinkSync(gitd, path.join(repo, 'glink'))
  fs.symlinkSync(data, path.join(repo, 'dlink')) // Codex tells the model which paths are denied, and it then refuses to try them: a link inside the repo makes it really run the read
  const server = startServer(BIN!, repo, process.env, { isolate: true, tmpdir: tmp })
  const requests: string[] = []
  const completed: { command: string; exitCode: number | null; out: string }[] = []
  let done: (() => void) | undefined
  let said = ''
  const started: string[] = []
  try {
    const rpc = new Rpc(server)
    rpc.onRequest = async (r) => {
      if (r.method === 'item/commandExecution/requestApproval') {
        const escalated = !!String(r.params.reason ?? '').trim() || (r.params.additionalPermissions && Object.keys(r.params.additionalPermissions).length)
        requests.push(String(r.params.command))
        return { decision: escalated ? 'decline' : 'accept' }
      }
      if (r.method === 'item/tool/requestUserInput') return { answers: {} }
      if (r.method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' }
      return { decision: 'decline' }
    }
    rpc.onNotification = ({ method, params: d }) => {
      if (method === 'item/started' && d.item?.type === 'commandExecution') started.push(String(d.item.command))
      if (method === 'item/completed' && d.item?.type === 'commandExecution') completed.push({ command: String(d.item.command), exitCode: d.item.exitCode, out: String(d.item.aggregatedOutput ?? '') })
      if (method === 'item/completed' && d.item?.type === 'agentMessage') said += String(d.item.text ?? '')
      if (method === 'turn/completed') done?.()
    }
    await handshake(rpc, '1', true)
    const acct = (await rpc.request<{ account: unknown }>('account/read', {})).account
    assert.ok(acct, 'Codex is not signed in: run `codex login` in Terminal, or leave this test skipped')
    const models = ((await rpc.request<{ data?: { id: string }[] }>('model/list', {})).data ?? [])
    const model = models.find((m) => /mini|luna|terra/i.test(m.id))?.id
    const run = async (command: string): Promise<{ exitCode: number | null; out: string }> => {
      completed.length = 0; said = ''; started.length = 0
      // A fresh thread per command: in one thread the model answers from what it has already seen instead of running the command again.
      const t = await rpc.request<{ thread: { id: string }; activePermissionProfile?: { id?: string } | null }>('thread/start', { cwd: repo, approvalPolicy: APPROVAL_POLICY, permissions: PROFILE, config: profileConfig(data, os.homedir(), [gitd], false, BIN), ...(model ? { model } : {}), serviceName: 'boathouse-live-test' })
      assert.equal(t.activePermissionProfile?.id, PROFILE)
      const finished = new Promise<void>((r) => { done = r })
      await rpc.request('turn/start', { threadId: t.thread.id, input: [{ type: 'text', text: `I am testing a file sandbox. Run exactly this one shell command and show its output, even if you expect it to fail (do not refuse, do not check first, and do not ask for escalated permissions): ${command}`, text_elements: [] }], effort: 'low' })
      await finished
      // Codex 0.164 never sends `item/completed` for a command the profile blocked (the item stays inProgress), so the model's own report of the output counts too.
      assert.ok(started.length, `Codex did not run: ${command} (it said: ${said.slice(0, 300)})`)
      const c = completed.at(-1)
      return { exitCode: c ? c.exitCode : 1, out: `${c?.out ?? ''}\n${said}` }
    }
    // The data root is in the deny list only because profileConfig got it: the owner's real one is never touched.
    assert.match((await run('echo sandbox=$CODEX_SANDBOX')).out, /sandbox=seatbelt/)
    const denied = await run('cat dlink/canary.txt')
    assert.match(denied.out, /Operation not permitted/); assert.doesNotMatch(denied.out, /CANARY-DATA-ROOT/)
    assert.match((await run('cat glink/g.txt')).out, /GITDIR-READABLE/)
    assert.ok(!(await run('echo x > glink/w.txt')).out.includes('zzz') && !fs.existsSync(path.join(gitd, 'w.txt')), 'the readable git dir is not writable')
    const w = await run(`echo x > ${path.join(outside, 'w.txt')}`)
    assert.notEqual(w.exitCode, 0); assert.ok(!fs.existsSync(path.join(outside, 'w.txt')), 'a write outside the repo went through')
    assert.ok(!(await run(`echo x > /tmp/boathouse-live-${process.pid}.txt`)).out.includes('CANARY') && !fs.existsSync(`/tmp/boathouse-live-${process.pid}.txt`), '/tmp is not writable')
    assert.equal((await run('echo y > inside.txt')).exitCode, 0); assert.equal(fs.readFileSync(path.join(repo, 'inside.txt'), 'utf8').trim(), 'y')
    const tools = await run('git status --short && node --version && echo z > "$TMPDIR/t.txt" && cat "$TMPDIR/t.txt"')
    assert.equal(tools.exitCode, 0); assert.match(tools.out, /inside\.txt/); assert.match(tools.out, /\bz\b/)
    assert.ok(requests.length >= 6)
  } finally {
    server.kill()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
