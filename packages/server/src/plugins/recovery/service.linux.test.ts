import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { deps, install, restart, status, uninstall } from './service.js'
import { systemNode, unit } from './service.linux.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-linux-'))
test.after(() => fs.rmSync(home, { recursive: true, force: true }))
const dataRoot = path.join(home, 'da ta')

test('systemd user service: off until asked; install, waiting, restart and uninstall with a fake systemctl', () => {
  const calls: string[] = []
  let active = 'activating', linger = 'Linger=no'
  Object.assign(deps, { platform: 'linux', home, electron: false, user: 'sam', run: (c: string, a: string[]) => {
    calls.push([c, ...a].join(' '))
    if (c === 'loginctl') return linger
    return a[1] === 'is-active' ? active : a[1] === 'is-enabled' ? 'enabled' : ''
  } })
  assert.equal(status(dataRoot, 4000).installed, false)
  assert.ok(!calls.some((c) => /enable|start/.test(c)), 'looking changes nothing')
  const s = install(dataRoot, 4000)
  assert.ok(s.installed && !s.running)
  assert.match(s.note!, /quit the app.*sudo loginctl enable-linger sam/)
  assert.ok(calls.includes(`systemctl --user enable ${s.label}`) && calls.includes(`systemctl --user restart --no-block ${s.label}`))
  const file = fs.readFileSync(s.file!, 'utf8')
  assert.match(file, /ExecStartPre=.*listen\(4000/)
  assert.match(file, /Restart=on-failure/)
  active = 'active'; linger = 'Linger=yes'
  assert.equal(status(dataRoot, 4000).note, undefined)
  assert.ok(restart(dataRoot, 4000).running)
  assert.equal(uninstall(dataRoot, 4000).installed, false)
  assert.ok(calls.includes(`systemctl --user disable ${s.label}`) && calls.includes(`systemctl --user stop --no-block ${s.label}`))
})

test('a unit somebody else wrote is left alone, and no systemd says so', () => {
  Object.assign(deps, { platform: 'linux', home, electron: false, run: () => '' })
  const f = status(dataRoot, 4000).file!
  fs.writeFileSync(f, 'mine\n')
  assert.throws(() => install(dataRoot, 4000), /left alone/)
  uninstall(dataRoot, 4000)
  assert.equal(fs.readFileSync(f, 'utf8'), 'mine\n')
  fs.rmSync(f)
  deps.run = () => { throw new Error('Failed to connect to bus') }
  assert.match(status(dataRoot, 4000).why!, /no systemd/)
})

test('the packaged app needs a system Node; % and $ in a path survive systemd', () => {
  deps.run = (bin) => { if (bin !== '/opt/n/node') throw new Error('ENOENT'); return 'v22.23.5\n' }
  assert.equal(systemNode('/x:/opt/n'), '/opt/n/node')
  deps.run = () => 'v20.1.0'
  assert.equal(systemNode('/opt/n'), undefined)
  const u = unit({ label: 'l', node: '/a b/node', args: ['/p/$x/100%/s.mjs'], cwd: '/p/100%', dataRoot: '/d', port: 4000, logFile: '/d/l.log' })
  assert.match(u, /ExecStart="\/a b\/node" "\/p\/\$\$x\/100%%\/s\.mjs"/)
  assert.match(u, /WorkingDirectory=\/p\/100%%\n/)
})
