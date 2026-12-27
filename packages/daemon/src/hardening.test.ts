import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createAudit } from './audit.js'
import { DENIED_COMMAND, DENIED_PATH, deniedCommand, deniedPath } from './deny.js'
import { scrubEnv } from './env.js'
import { createExecutor, HALTED, type DaemonSettings } from './executor.js'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'hard-home-')))
const data = join(home, '.boathouse')
mkdirSync(data, { recursive: true })
const ctx = { home, dataRoot: data }
const h = (...p: string[]) => join(home, ...p)

test('deniedPath: protected locations denied, ordinary files allowed', () => {
  for (const p of [
    join(data, 'settings.json'), data, h('.grokbot', 'x'), h('.grokbot-clone', 'settings.json'), h('.ssh/id_ed25519'), h('.aws/credentials'),
    h('Library/Keychains/x'), h('Library/Application Support/Google/Chrome/Default/Cookies'),
    h('Library/Messages/chat.db'), h('Library/Messages/Attachments/x.jpg'), h('Library/Application Support/AddressBook/AddressBook-v22.abcddb'), h('.claude/.credentials.json'), h('proj/.env'), h('proj/.env.local'),
    // S14
    h('.npmrc'), h('.netrc'), h('.git-credentials'), h('.config/gh/hosts.yml'), h('.docker/config.json'), h('.kube/config'), h('.pypirc'), h('.cargo/credentials.toml'), h('.config/op/config'), h('.claude.json'),
    h('Library/Mail/V10/x.emlx'), h('Library/Application Support/Arc/User Data/Default/Login Data'), h('Library/Application Support/Microsoft Edge/Default/Login Data'), h('Library/Application Support/Slack/Cookies'), h('Library/Application Support/1Password/x'),
  ]) assert.ok(deniedPath(p, ctx), p)
  for (const p of [h('proj/.env.example'), h('Documents/notes.txt')]) assert.ok(!deniedPath(p, ctx), p)
})

test('deniedPath: ~/.boathouse is denied whichever data root is active', () => {
  for (const dataRoot of [h('.boathouse'), h('.grokbot-clone')]) {
    assert.ok(deniedPath(h('.boathouse', 'secrets.key'), { home, dataRoot }), `boathouse, root ${dataRoot}`)
    assert.ok(deniedPath(h('.grokbot-clone', 'secrets.key'), { home, dataRoot }), `grokbot-clone, root ${dataRoot}`)
  }
})

test('deniedCommand positives', () => {
  for (const c of [
    'cat ~/.ssh/id_ed25519', 'cat $HOME/.aws/credentials', 'security find-generic-password -s x',
    'security dump-keychain', 'rm -rf ~', 'rm -rf /', 'rm -rf $HOME', 'sudo ls', 'diskutil eraseDisk JHFS+ x disk2',
    'dd if=/dev/zero of=/dev/disk2', 'launchctl bootout gui/501/x', 'defaults write com.x.grokbot y', 'defaults write com.natejly.boathouse y',
    `osascript -e 'tell application "System Events" to keystroke "a"'`, 'cat .env',
    'sqlite3 ~/Library/Messages/chat.db "select text from message"', 'cat $HOME/Library/Messages/chat.db', `cat ${h('Library/Messages/chat.db')}`, `ls "${h('Library/Application Support/AddressBook')}"`,
    `osascript -e 'tell application "Messages" to send "hi" to buddy "+1415"'`, `osascript -e 'tell app "messages" to quit'`,
    'cat ~/.boathouse/settings.json', 'cat ~/.grokbot-clone/settings.json', `cat ${data}/settings.json`, 'ls ~/.boathouse',
  ]) assert.ok(deniedCommand(c, ctx), c)
})

test('deniedCommand negatives', () => {
  for (const c of ['ls -la', 'rm -rf ./build', 'rm -rf ~/work/tmp', 'git status', 'npm test', 'cat README.md', 'echo security'])
    assert.ok(!deniedCommand(c, ctx), c)
})

test('scrubEnv strips secrets, keeps the rest', () => {
  const out = scrubEnv({
    ANTHROPIC_API_KEY: 'a', CLAUDE_KEY: 'b', GITHUB_TOKEN: 'c', AWS_SECRET_ACCESS_KEY: 'd', OPENAI_API_KEY: 'e',
    BOATHOUSE_UC_CREDENTIAL: 'f', MY_PASSWORD: 'g', PATH: '/bin', HOME: '/h', LANG: 'en_US.UTF-8',
  })
  assert.deepEqual(Object.keys(out).sort(), ['HOME', 'LANG', 'PATH'])
})

// ---- executor end to end ----
const settings: DaemonSettings = { localToolPermission: 'always', localRoot: home }
function setup() {
  const frames: ResponseFrame[] = []
  const auditRoot = mkdtempSync(join(tmpdir(), 'hard-audit-'))
  const ex = createExecutor({ journal: null, undoRoot: join(auditRoot, 'undo'), getSettings: () => settings, send: (f) => frames.push(f), audit: createAudit(auditRoot), deny: ctx })
  return { frames, ex, auditFile: join(auditRoot, 'local-exec-audit.jsonl') }
}
const exec = (id: string, command: string): RequestFrame => ({ type: 'exec', requestId: id, kind: 'shell', command, timeoutSec: 30, authorizedBy: 'approval' })
const out = (fs: ResponseFrame[]) => fs.flatMap((f) => (f.type === 'client' ? [f.chunk] : [])).join('')

test('denied command is refused and never spawns', async () => {
  settings.halted = false
  const { frames, ex } = setup()
  const marker = join(home, 'spawned')
  await ex.handle(exec('1', `sudo touch ${marker}; echo SPAWNED`))
  assert.deepEqual(frames.map((f) => f.type), ['refused'])
  assert.match((frames[0] as { reason: string }).reason, new RegExp(DENIED_COMMAND.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")))
  assert.equal(out(frames), '')
  assert.throws(() => statSync(marker))
})

test('read through a symlink into ~/.ssh is denied; upload to denied path refused', async () => {
  settings.halted = false
  mkdirSync(h('.ssh'), { recursive: true })
  writeFileSync(h('.ssh/id_ed25519'), 'PRIVATE')
  symlinkSync(h('.ssh'), h('innocent'))
  const { frames, ex } = setup()
  const b64 = Buffer.from('x').toString('base64')
  await ex.handle({ type: 'read', requestId: 'r', path: h('innocent/id_ed25519'), authorizedBy: 'approval' })
  await ex.handle({ type: 'upload', requestId: 'u', path: h('.aws/credentials'), contentBase64: b64, authorizedBy: 'approval' })
  await ex.handle({ type: 'upload', requestId: 'u2', path: h('app/.env'), contentBase64: b64, authorizedBy: 'approval' })
  assert.deepEqual(frames.map((f) => f.type), ['refused', 'refused', 'refused'])
  assert.ok(frames.every((f) => f.type === 'refused' && f.reason === DENIED_PATH))
  assert.throws(() => statSync(h('.aws/credentials')))
  assert.throws(() => statSync(h('app/.env')))
  assert.ok(!JSON.stringify(frames).includes(Buffer.from('PRIVATE').toString('base64')))
})

test('halted refuses everything, even under always', async () => {
  settings.halted = true
  try {
    const { frames, ex } = setup()
    await ex.handle(exec('h1', 'echo hi'))
    await ex.handle({ type: 'read', requestId: 'h2', path: h('x'), authorizedBy: 'approval' })
    await ex.handle({ type: 'ls', requestId: 'h3', path: home, authorizedBy: 'approval' })
    await ex.handle({ type: 'upload', requestId: 'h4', path: h('x'), contentBase64: '', authorizedBy: 'approval' })
    assert.equal(frames.length, 4)
    assert.ok(frames.every((f) => f.type === 'refused' && f.reason === HALTED))
  } finally { settings.halted = false }
})

test('flipping halted cancels a running sleep within ~2 s', async () => {
  settings.halted = false
  const { frames, ex } = setup()
  const p = ex.handle(exec('s', 'sleep 30'))
  await new Promise((r) => setTimeout(r, 300))
  const t0 = Date.now()
  settings.halted = true
  try { await p } finally { settings.halted = false }
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0}ms`)
  const exit = frames.find((f) => f.type === 'control' && f.event === 'exit')
  assert.ok(exit && exit.type === 'control' && exit.signal === 'SIGKILL')
})

test('spawned shell has BOATHOUSE_AGENT=1 and none of the secrets', async () => {
  settings.halted = false
  const saved = { ...process.env }
  Object.assign(process.env, {
    ANTHROPIC_API_KEY: 'sk-ant-LEAK', GITHUB_TOKEN: 'ghp_LEAK', AWS_SECRET_ACCESS_KEY: 'aws_LEAK',
    OPENAI_API_KEY: 'sk-LEAK', BOATHOUSE_UC_CREDENTIAL: 'uc_LEAK', MY_PASSWORD: 'pw_LEAK', CLAUDE_KEY: 'ck_LEAK',
  })
  try {
    const { frames, ex } = setup()
    await ex.handle(exec('e', 'env'))
    const text = out(frames)
    assert.match(text, /^BOATHOUSE_AGENT=1$/m)
    assert.match(text, /^PATH=/m)
    assert.doesNotMatch(text, /LEAK/)
    for (const k of ['ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY', 'BOATHOUSE_UC_CREDENTIAL', 'MY_PASSWORD', 'CLAUDE_KEY'])
      assert.doesNotMatch(text, new RegExp(`^${k}=`, 'm'))
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
  }
})

test('audit log is 0600 and holds no command text, upload content or credential', async () => {
  settings.halted = false
  process.env.BOATHOUSE_UC_CREDENTIAL = 'uc_SECRETVALUE'
  try {
    const { frames, ex, auditFile } = setup()
    await ex.handle(exec('a1', 'echo UNIQUECMDTEXT_12345'))
    const body = Buffer.from('UNIQUEUPLOADBODY').toString('base64')
    await ex.handle({ type: 'upload', requestId: 'a2', path: h('up/file.txt'), contentBase64: body, authorizedBy: 'approval' })
    assert.match(out(frames), /UNIQUECMDTEXT_12345/) // command did run
    assert.equal(statSync(auditFile).mode & 0o777, 0o600)
    const log = readFileSync(auditFile, 'utf8')
    assert.ok(log.includes('"requestId":"a1"') && log.includes('"ev":"exit"'))
    for (const s of ['UNIQUECMDTEXT', 'UNIQUEUPLOADBODY', body, 'SECRETVALUE'])
      assert.ok(!log.includes(s), s)
  } finally { delete process.env.BOATHOUSE_UC_CREDENTIAL }
})

test('exec with a shell the daemon lacks is refused; shell zsh runs as before', async () => {
  settings.halted = false
  const { frames, ex } = setup()
  await ex.handle({ ...exec('ps', 'echo hi'), shell: 'powershell' } as RequestFrame)
  assert.deepEqual(frames.map((f) => f.type === 'refused' && f.reason), ['This computer has no powershell'])
  const z = setup()
  await z.ex.handle({ ...exec('z', 'echo zsh-ok'), shell: 'zsh' } as RequestFrame)
  assert.match(out(z.frames), /zsh-ok/)
})

test('exec: sh runs on a machine without zsh, zsh there is refused by name, no shell runs the machine\'s own', async () => {
  settings.halted = false
  const mk = () => {
    const frames: ResponseFrame[] = []
    return { frames, ex: createExecutor({ journal: null, undoRoot: join(home, 'undo'), getSettings: () => settings, send: (f) => frames.push(f), deny: ctx, hasZsh: () => false }) }
  }
  const a = mk()
  await a.ex.handle({ ...exec('s', 'echo sh-ok'), shell: 'sh' } as RequestFrame)
  assert.match(out(a.frames), /sh-ok/)
  const b = mk()
  await b.ex.handle({ ...exec('z', 'echo no'), shell: 'zsh' } as RequestFrame)
  assert.deepEqual(b.frames.map((f) => f.type === 'refused' && f.reason), ['This computer has no zsh'])
  const c = mk()
  await c.ex.handle(exec('n', 'echo own-ok'))
  assert.match(out(c.frames), /own-ok/)
})

test('upload replaces atomically and keeps the existing mode', async () => {
  settings.halted = false
  const f = h('atomic/script.sh')
  mkdirSync(h('atomic'), { recursive: true })
  writeFileSync(f, 'old', { mode: 0o755 })
  const { frames, ex } = setup()
  await ex.handle({ type: 'upload', requestId: 'at', path: f, contentBase64: Buffer.from('new').toString('base64'), authorizedBy: 'approval' })
  assert.equal(frames[0]?.type, 'file')
  assert.equal(readFileSync(f, 'utf8'), 'new')
  assert.equal(statSync(f).mode & 0o777, 0o755)
  assert.deepEqual(readdirSync(h('atomic')), ['script.sh']) // no temp file left behind
})
