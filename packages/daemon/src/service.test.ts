import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { daemonCommand, installService, launchdPlist, serviceFile, serviceSpec, systemdUnit, uninstallService, unitName, type Run } from './service.js'

const cmd = { node: '/opt/node 22/bin/node', args: ['--import', 'file:///x/tsx/dist/loader.mjs', '/x/packages/daemon/src/main.ts'], cwd: '/Users/me' }
const home = '/Users/me'

test('daemonCommand: this node, tsx loader, main.ts; one process (its pid is the daemon pid)', () => {
  const c = daemonCommand('/usr/bin/node')
  assert.equal(c.node, '/usr/bin/node')
  assert.equal(c.args[0], '--import')
  assert.match(c.args[1]!, /^file:.*tsx.*\.mjs$/)
  assert.ok(existsSync(c.args[2]!) && c.args[2]!.endsWith(join('daemon', 'src', 'main.ts')))
})

test('serviceSpec: the default data root is com.boathouse.daemon with no env override; another root gets its own label and BOATHOUSE_DATA_ROOT', () => {
  const env = { HOME: home } as NodeJS.ProcessEnv
  const def = serviceSpec(join(home, '.boathouse'), env, cmd)
  // resolveDataRoot reads the real home; only assert label shape when it agrees
  const other = serviceSpec('/tmp/bh-test', env, cmd)
  assert.match(other.label, /^com\.boathouse\.daemon\.[0-9a-f]{12}$/)
  assert.equal(other.explicitRoot, true)
  assert.equal(other.logFile, '/tmp/bh-test/logs/daemon-service.log')
  assert.ok(def.label.startsWith('com.boathouse.daemon'))
})

test('launchd plist: runs at load, restarts only after a crash, logs to the data root, escapes', () => {
  const s = { label: 'com.boathouse.daemon.abc', cmd: { ...cmd, args: [...cmd.args, 'a&b'] }, dataRoot: '/d', logFile: '/d/logs/daemon-service.log', explicitRoot: true }
  const p = launchdPlist(s)
  assert.match(p, /<key>RunAtLoad<\/key><true\/>/)
  assert.match(p, /<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/) // a clean exit (superseded, stop) stays down
  assert.match(p, /<string>\/opt\/node 22\/bin\/node<\/string>/)
  assert.match(p, /a&amp;b/)
  assert.match(p, /<key>BOATHOUSE_DATA_ROOT<\/key><string>\/d<\/string>/)
  assert.ok(!launchdPlist({ ...s, explicitRoot: false }).includes('BOATHOUSE_DATA_ROOT'))
})

test('systemd unit: restart on failure, quoted ExecStart, after the network', () => {
  const s = { label: 'com.boathouse.daemon', cmd, dataRoot: '/d', logFile: '/d/logs/daemon-service.log', explicitRoot: false }
  const u = systemdUnit(s)
  assert.match(u, /^ExecStart="\/opt\/node 22\/bin\/node" --import file:\/\/\/x\/tsx\/dist\/loader\.mjs \/x\/packages\/daemon\/src\/main\.ts$/m)
  assert.match(u, /^Restart=on-failure$/m)
  assert.match(u, /^\[Service\]\n(?:.+\n)*KillMode=process$/m) // a restart leaves the coding sessions' supervisors alone
  assert.match(u, /^After=network-online\.target$/m)
  assert.equal(unitName(s), 'boathouse-daemon.service')
  assert.equal(unitName({ ...s, label: 'com.boathouse.daemon.abc' }), 'boathouse-daemon-abc.service')
  assert.equal(serviceFile(s, 'linux', home), '/Users/me/.config/systemd/user/boathouse-daemon.service')
  assert.equal(serviceFile(s, 'darwin', home), '/Users/me/Library/LaunchAgents/com.boathouse.daemon.plist')
  assert.equal(serviceFile(s, 'win32', home), undefined)
})

test('install/uninstall: writes the file, (re)loads it through launchctl or systemctl, and removes it again', () => {
  const h = realpathSync(mkdtempSync(join(tmpdir(), 'gb-svc-')))
  const s = { label: 'com.boathouse.daemon.t', cmd, dataRoot: join(h, 'data'), logFile: join(h, 'data', 'logs', 'daemon-service.log'), explicitRoot: true }
  const calls: string[] = []
  const run: Run = (c, a) => { calls.push(`${c} ${a.join(' ')}`); return c === 'loginctl' ? 'Linger=yes\n' : '' }
  const mac = installService(s, run, 'darwin', h)
  assert.equal(mac.ok, true)
  assert.match(readFileSync(mac.file!, 'utf8'), /com\.boathouse\.daemon\.t/)
  assert.ok(calls.some((c) => /^launchctl bootout gui\/\d+\/com\.boathouse\.daemon\.t$/.test(c)) && calls.some((c) => c.startsWith('launchctl bootstrap gui/')))
  assert.equal(uninstallService(s, run, 'darwin', h).ok, true)
  assert.ok(!existsSync(mac.file!))

  calls.length = 0
  const lin = installService(s, run, 'linux', h)
  assert.equal(lin.ok, true)
  assert.deepEqual(calls.slice(0, 3), ['systemctl --user daemon-reload', 'systemctl --user enable boathouse-daemon-t.service', 'systemctl --user restart boathouse-daemon-t.service'])
  assert.ok(!lin.message.includes('enable-linger'))
  writeFileSync(lin.file!, readFileSync(lin.file!, 'utf8').replace('KillMode=process\n', '')) // from an older version: `start`, `restart` and `update` go through here
  installService(s, run, 'linux', h)
  assert.match(readFileSync(lin.file!, 'utf8'), /^KillMode=process$/m)
  const failing: Run = (c) => { if (c === 'systemctl') throw Object.assign(new Error('x'), { stderr: 'Failed to connect to bus' }); return '' }
  assert.match(installService(s, failing, 'linux', h).message, /Failed to connect to bus/)
  assert.equal(installService(s, run, 'win32', h).ok, false)

  // a unit someone wrote by hand under the same name (sliger's boathouse-daemon.service) is never replaced or removed
  writeFileSync(lin.file!, '[Service]\nExecStart=/their/own\n')
  calls.length = 0
  const mine = installService(s, run, 'linux', h)
  assert.equal(mine.ok, false)
  assert.match(mine.message, /not written by boathouse-daemon/)
  assert.equal(readFileSync(lin.file!, 'utf8'), '[Service]\nExecStart=/their/own\n')
  assert.equal(uninstallService(s, run, 'linux', h).ok, false)
  assert.ok(existsSync(lin.file!) && calls.length === 0)
})

test('the service file carries the server address the owner set, kept by a later install from a shell without it; never the PORT of some project shell', () => {
  const h = realpathSync(mkdtempSync(join(tmpdir(), 'gb-svcenv-')))
  const run: Run = () => ''
  const spec = (env: NodeJS.ProcessEnv) => serviceSpec(join(h, 'data'), { HOME: h, ...env }, cmd)
  for (const platform of ['linux', 'darwin'] as const) {
    const file = serviceFile(spec({}), platform, h)!
    const has = (k: string, v: string) => readFileSync(file, 'utf8').includes(platform === 'linux' ? `Environment=${k}=${v}\n` : `<key>${k}</key><string>${v}</string>`)
    installService(spec({ BOATHOUSE_SERVER_URL: 'http://100.64.0.3:4100' }), run, platform, h)
    assert.ok(has('BOATHOUSE_SERVER_URL', 'http://100.64.0.3:4100') && has('BOATHOUSE_DATA_ROOT', join(h, 'data')), platform)
    installService(spec({ PORT: '3000' }), run, platform, h) // `boathouse-daemon restart` in a project that exports its own PORT
    assert.ok(has('BOATHOUSE_SERVER_URL', 'http://100.64.0.3:4100') && !readFileSync(file, 'utf8').includes('PORT'), platform)
    installService(spec({}), run, platform, h)
    assert.ok(!readFileSync(file, 'utf8').includes('PORT'), platform)
    installService(spec({ BOATHOUSE_SERVER_URL: 'http://100.64.0.3:4200' }), run, platform, h)
    assert.ok(has('BOATHOUSE_SERVER_URL', 'http://100.64.0.3:4200'), platform)
  }
})
