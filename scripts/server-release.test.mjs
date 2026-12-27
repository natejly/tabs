// The keys here are made for the test and deleted with its folder.
// The last test builds the real release (npm, a download of Node the first time) and starts it. It needs Linux x64, as the release does.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { sha256 } from './local-bins.mjs'
import { NODE, build, check, checkPackages, hostCommands, sign, tooNew, tryOut, withServer } from './server-release.mjs'
import { bundle } from './stage-server.mjs'

const root = resolve(import.meta.dirname, '..')
const temp = (t) => { const d = mkdtempSync(join(tmpdir(), 'tabs-release-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d }
const makeKey = (dir, name) => { const key = join(dir, name); execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', key]); return key }

test('only an unchanged release signed with the right key passes the check', (t) => {
  const d = temp(t), key = makeKey(d, 'key'), other = makeKey(d, 'other'), rel = join(d, 'rel'), at = (f) => join(rel, f)
  mkdirSync(rel)
  const fresh = () => {
    writeFileSync(at('a.tar.gz'), 'an archive')
    writeFileSync(at('manifest.json'), JSON.stringify({ version: '1.2.3', archive: { name: 'a.tar.gz', sha256: sha256(at('a.tar.gz')) } }))
    sign(rel, key)
  }
  const refused = (what, why, pub = key) => { assert.throws(() => check(rel, `${pub}.pub`), why, what); fresh() }
  fresh()
  assert.equal(check(rel, `${key}.pub`).version, '1.2.3')
  refused('another key', /was not signed with/, other)
  writeFileSync(at('a.tar.gz'), 'an archivf'); refused('one byte of the archive', /not the archive/)
  writeFileSync(at('manifest.json'), readFileSync(at('manifest.json'), 'utf8').replace('1.2.3', '1.2.4')); refused('one byte of the manifest', /was changed/)
  rmSync(at('manifest.json.sig')); refused('no signature', /was not signed/)
  rmSync(at('manifest.json.sig')); execFileSync('ssh-keygen', ['-q', '-Y', 'sign', '-f', key, '-n', 'file', at('manifest.json')], { stdio: 'ignore' }); refused('a signature for another purpose', /was not signed/)
  sign(rel, other); refused('signed again with another key', /was not signed/)
  assert.equal(check(rel, `${key}.pub`).version, '1.2.3', 'and it is good again when put back')
})

test('an archive that is not the one in the manifest is not signed, also when only the private key is there', (t) => {
  const d = temp(t), key = makeKey(d, 'key'), rel = join(d, 'rel'), at = (f) => join(rel, f)
  rmSync(`${key}.pub`)
  mkdirSync(rel)
  writeFileSync(at('a.tar.gz'), 'an archive')
  writeFileSync(at('manifest.json'), JSON.stringify({ version: '1.2.3', archive: { name: 'a.tar.gz', sha256: sha256(at('a.tar.gz')) } }))
  const signIt = () => spawnSync(process.execPath, [join(root, 'scripts/server-release.mjs'), 'sign', rel, '--key', key], { encoding: 'utf8' })
  assert.match(signIt().stdout, /^Signed: /m)
  rmSync(at('manifest.json.sig'))
  writeFileSync(at('a.tar.gz'), 'an archive!')
  const r = signIt()
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /a\.tar\.gz is not the archive/)
  assert.equal(existsSync(at('manifest.json.sig')), false)
})

test('every file in the hosted commands folder becomes a host command, beside pair', (t) => {
  const d = temp(t), dir = 'packages/server/src/plugins/hosted/commands'
  assert.deepEqual(hostCommands(d), { pair: 'scripts/pair.ts' })
  mkdirSync(join(d, dir), { recursive: true })
  for (const f of ['update.ts', 'new-owner-token.ts', 'update.test.ts', 'notes.md']) writeFileSync(join(d, dir, f), '')
  assert.deepEqual(hostCommands(d), { pair: 'scripts/pair.ts', update: `${dir}/update.ts`, 'new-owner-token': `${dir}/new-owner-token.ts` })
})

test('a module compiled on a system newer than Ubuntu 24.04 is noticed', () => {
  const asks = (...s) => tooNew(Buffer.from(`\x7fELF\0${s.join('\0')}\0`, 'latin1'))
  assert.deepEqual(asks('GLIBC_2.2.5', 'GLIBC_2.4', 'GLIBC_2.39', 'GLIBCXX_3.4.33', 'CXXABI_1.3.15'), [])
  assert.deepEqual(asks('GLIBC_2.38', 'GLIBC_2.41', 'GLIBC_2.41', 'GLIBCXX_3.4.34'), ['GLIBC_2.41', 'GLIBCXX_3.4.34'])
})

test('a package that is not the one in pnpm-lock.yaml stops the build', (t) => {
  const d = temp(t), at = (n) => join(d, 'node_modules', n)
  const [, integrity] = /'?better-sqlite3@[\d.]+'?:\n +resolution: \{integrity: (sha512-[^}]+)\}/.exec(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'))
  const got = (hash) => writeFileSync(at('.package-lock.json'), JSON.stringify({ packages: { 'node_modules/better-sqlite3': { version: '1.0.0', integrity: hash } } }))
  mkdirSync(at('better-sqlite3'), { recursive: true })
  got(integrity); checkPackages(d)
  got(`${integrity.slice(0, -4)}AAA=`); assert.throws(() => checkPackages(d), /better-sqlite3 1\.0\.0 is not the package/)
})

test('a release that does not start is not a release, and says why', async (t) => {
  const d = temp(t), archive = join(d, 'a.tar.gz')
  mkdirSync(join(d, 'rel/node/bin'), { recursive: true })
  writeFileSync(join(d, 'rel/node/bin/node'), '#!/bin/sh\necho "Cannot find package x"\nexit 1\n'); chmodSync(join(d, 'rel/node/bin/node'), 0o755)
  execFileSync('tar', ['-czf', archive, '-C', join(d, 'rel'), 'node'])
  await assert.rejects(tryOut(archive, { version: '1', commit: 'c' }), /does not start: no answer from \/health\.\nCannot find package x/)
})

test('the pairing and daemon commands also run through a link to their folder, as /opt/tabs/current is', async (t) => {
  const d = temp(t)
  await bundle({ pair: 'scripts/pair.ts', cli: 'packages/daemon/src/cli.ts' }, join(d, 'v1'))
  symlinkSync('v1', join(d, 'current'))
  const start = (f, arg) => spawnSync(process.execPath, [join(d, 'current', f), arg], { cwd: d, env: { HOME: d, PATH: d, BOATHOUSE_DATA_ROOT: join(d, 'data') }, encoding: 'utf8' })
  const pair = start('pair.mjs', '--nonsense'), cli = start('cli.mjs', 'nonsense')
  assert.match(pair.stderr, /Unknown option --nonsense/)
  assert.equal(pair.status, 2)
  assert.match(cli.stderr, /Unknown command "nonsense"/)
  assert.equal(cli.status, 2)
})

test('the Node in the release is the one the repo is tested with', () => assert.equal(NODE.version, readFileSync(join(root, '.nvmrc'), 'utf8').trim()))

// In a network of its own, with a stand-in for Tailscale and its address: the server listens there, and no real tailnet is touched.
const PAIR = `
import { spawn, execFileSync } from 'node:child_process'
const [dir, home] = process.argv.slice(1), node = dir + '/node/bin/node'
const env = { HOME: home, PATH: home + '/bin', PORT: '4310', BOATHOUSE_DATA_ROOT: home + '/data', BOATHOUSE_RESOURCES: dir, BOATHOUSE_FAKE_PROVIDER: '1' }
const server = spawn(node, [dir + '/server/server.mjs'], { cwd: home, env, stdio: ['ignore', 2, 2] })
let health
for (let i = 0; i < 300 && !health; i++) { await new Promise((r) => setTimeout(r, 200)); health = await fetch('http://127.0.0.1:4310/health').then((r) => r.json(), () => undefined) }
let paired
try { paired = execFileSync(node, [dir + '/host/pair.mjs', '--owner', '--bind', '--yes'], { cwd: home, env, encoding: 'utf8' }) } finally { server.kill() }
console.log(JSON.stringify({ health, paired }))`

test('a built release starts with nothing else installed, and so do its daemon and its pairing command', { skip: `${process.platform}-${process.arch}` === 'linux-x64' ? false : 'a release is built on Linux x64' }, async (t) => {
  const d = temp(t), key = makeKey(d, 'key'), now = new Date('2026-01-02T03:04:05Z')
  execFileSync('mkfifo', [join(d, '.env')]) // where a developer keeps one: beside the folder for releases. Whoever reads this one waits for ever, so the release is not tried with it.
  const out = await build(join(d, 'out'), now)
  sign(out, key)
  const m = check(out, `${key}.pub`)
  assert.match(m.version, /^\d+\.\d+\.\d+.*\+20260102030405$/)
  assert.deepEqual(readdirSync(out).sort(), ['manifest.json', 'manifest.json.sig', `tabs-server-${m.version}-linux-x64.tar.gz`])
  assert.deepEqual(readdirSync(dirname(out)), [`tabs-server-${m.version}`], 'no work files are left')
  const { archive, ...about } = m
  assert.equal(about.buildTime, now.toISOString())
  assert.ok(about.data.database > 1)

  const dir = join(d, 'opt/tabs/releases/new'), current = join(d, 'opt/tabs/current'), node = join(dir, 'node/bin/node') // as on a server
  mkdirSync(dir, { recursive: true })
  symlinkSync('releases/new', current)
  const listing = execFileSync('tar', ['-tvzf', join(out, archive.name)], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n')
  assert.deepEqual(listing.filter((l) => !/^[-dl]rw[x-]r-[x-]r-[x-] 0\/0 /.test(l) && !l.startsWith('l')), [], 'root owns all of it, anyone can read it, nobody else can change it')
  execFileSync('tar', ['-xzf', join(out, archive.name), '-C', dir])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')), about)
  assert.equal(execFileSync(node, ['--version'], { encoding: 'utf8' }).trim(), `v${NODE.version}`)
  // What the setup script and the services start.
  for (const f of ['server/server.mjs', 'daemon/daemon.mjs', 'daemon/cli.mjs', 'tabs/tabs.mjs', 'canvas-kit/runtime.js', ...Object.keys(hostCommands()).map((c) => `host/${c}.mjs`)]) assert.ok(lstatSync(join(dir, f)).isFile(), f)
  assert.equal(existsSync(join(dir, 'hosted')), existsSync(join(root, 'packaging/hosted')))
  // Bundles leave the native modules out: a command that opens the database, and the daemon's terminals, must find them.
  const load = (from, code) => execFileSync(node, ['--input-type=module', '-e', code], { cwd: join(dir, from), env: { PATH: '' }, encoding: 'utf8' }).trim()
  assert.equal(load('host', "import D from 'better-sqlite3'; console.log(new D(':memory:').prepare('select 1 + 1 as n').get().n)"), '2')
  assert.equal(load('daemon', "import p from 'node-pty'; p.spawn('/bin/echo', ['hi'], {}).onData((s) => console.log(s.trim()))"), 'hi')

  await withServer(dir, join(d, 'home'), m, (env) => {
    // The server's address for the daemon: without one it looks on port 4000, where this computer's own server may be.
    const go = (...args) => spawnSync(join(current, 'node/bin/node'), args, { cwd: env.HOME, env: { ...env, PATH: '/usr/bin:/bin', BOATHOUSE_SERVER_URL: `http://127.0.0.1:${env.PORT}` }, encoding: 'utf8', timeout: 60_000 })
    const pair = go(join(current, 'host/pair.mjs'), '--owner', '--yes')
    assert.match(pair.stderr, /This server has no Tailscale address set/, 'it asked the server, and went no further without an address')
    assert.equal(pair.status, 1)
    const cli = join(current, 'daemon/cli.mjs'), said = (r) => r.stdout + r.stderr
    let started, stopped
    try { started = go(cli, 'start') } finally { stopped = go(cli, 'stop') }
    const log = join(env.BOATHOUSE_DATA_ROOT, 'logs/daemon.log')
    assert.equal(started.status, 0, `${said(started)}\n${existsSync(log) ? readFileSync(log, 'utf8') : ''}`)
    assert.match(said(stopped), /Stopped the daemon/)
  })

  const net = 'ip link set lo up && ip link add tailscale0 type dummy && ip addr add 100.64.0.1/32 dev tailscale0 && ip link set tailscale0 up'
  const mayNet = spawnSync('unshare', ['-Urn', 'sh', '-c', net]).status === 0
  await t.test('and it mints a pairing code', { skip: mayNet ? false : 'this terminal may not make a network of its own (AppArmor)' }, () => {
    const home = join(d, 'home-net')
    mkdirSync(join(home, 'bin'), { recursive: true })
    writeFileSync(join(home, 'bin/tailscale'), '#!/bin/sh\necho 100.64.0.1\n'); chmodSync(join(home, 'bin/tailscale'), 0o755)
    const r = spawnSync('unshare', ['-Urn', 'sh', '-c', `${net} && exec "$@"`, 'sh', node, '--input-type=module', '-e', PAIR, dir, home], { encoding: 'utf8', timeout: 120_000 })
    assert.equal(r.status, 0, r.stderr)
    const { health, paired } = JSON.parse(r.stdout.trim().split('\n').at(-1))
    assert.equal(health.version, m.version)
    assert.equal(health.commit, m.commit)
    assert.match(paired, /Address: +http:\/\/100\.64\.0\.1:4310\n +Code: +\d{8}\n/)
  })
})
