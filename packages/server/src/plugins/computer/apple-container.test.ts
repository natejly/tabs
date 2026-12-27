import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { Sandbox } from '../../slots.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createDockerBox, HARDENING_FLAGS, type DockerFn } from './docker.js'
import { createDockerDisplay } from './docker-display.js'
import { appleBackend, containerInstalled } from './backend.js'

process.env.BOATHOUSE_BIN_DIRS = '' // "not installed" tests set PATH to an empty dir; the extra bin dirs would still find a real install
const ok = { stdout: '', stderr: '', combined: '', code: 0 }

test('container CLI: ready only when `container` is on PATH', () => {
  const saved = process.env.PATH
  try {
    process.env.PATH = fs.mkdtempSync(path.join(os.tmpdir(), 'nocontainer-'))
    assert.equal(containerInstalled(), false)
    assert.equal(appleBackend.installed(), false)
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'container-'))
    fs.writeFileSync(path.join(bin, 'container'), '#!/bin/sh\n', { mode: 0o755 })
    process.env.PATH = bin
    assert.equal(containerInstalled(), true)
  } finally {
    process.env.PATH = saved
  }
})

test('apple prepare: same image and volumes, drops flags the CLI does not have, uppercases memory', () => {
  const args = ['run', '-d', '--name', 'boathouse-box-a1', '-v', 'boathouse-box-a1:/home/box', '-v', 'boathouse-box-a1-chrome:/home/chrome', '-w', '/home/box', '--memory', '2g', '--cpus', '2', '--shm-size', '512m', '--init', ...HARDENING_FLAGS, 'boathouse-box-display:4', 'sleep', 'infinity']
  const spec = appleBackend.prepare(args)
  assert.ok(spec.args)
  const joined = spec.args.join(' ')
  assert.equal(spec.args.at(-3), 'boathouse-box-display:4')
  assert.deepEqual(spec.args.slice(-2), ['sleep', 'infinity'])
  assert.ok(joined.includes('-v boathouse-box-a1:/home/box'))
  assert.ok(joined.includes('-v boathouse-box-a1-chrome:/home/chrome'))
  assert.ok(joined.includes('--cap-drop ALL') && joined.includes('--cap-add CHOWN') && joined.includes('--label boathouse.clone=1'))
  assert.ok(!joined.includes('--security-opt') && !joined.includes('--pids-limit'))
  assert.ok(joined.includes('--init'))
  assert.ok(joined.includes('--memory 2G') && joined.includes('--shm-size 512M'))
})

test('apple inspect and list: JSON maps back to the docker fields the box manager reads', () => {
  const body = JSON.stringify([{ configuration: { id: 'boathouse-box-a1', image: { reference: 'boathouse-box-display:4' }, mounts: [{ destination: '/home/box' }, { destination: '/home/chrome' }], labels: { 'boathouse.clone': '1' } }, status: 'running' }])
  const running = appleBackend.normalize(['inspect', '-f', '{{.State.Running}}', 'boathouse-box-a1'], { ...ok, stdout: body })
  assert.equal(running.stdout.trim(), 'true')
  const stopped = appleBackend.normalize(
    ['inspect', '-f', '{{.State.Running}}', 'boathouse-box-a1'],
    { ...ok, stdout: JSON.stringify([{ status: { state: 'stopped', networks: [] }, configuration: { image: { reference: 'img' }, mounts: [] } }]) },
  )
  assert.equal(stopped.stdout.trim(), 'false')
  const image = appleBackend.normalize(['inspect', '-f', '{{.Config.Image}}', 'boathouse-box-a1'], { ...ok, stdout: body })
  assert.equal(image.stdout.trim(), 'boathouse-box-display:4')
  const mounts = appleBackend.normalize(['inspect', '-f', '{{range .Mounts}}{{.Destination}} {{end}}', 'boathouse-box-a1'], { ...ok, stdout: body })
  assert.deepEqual(mounts.stdout.split(' ').filter(Boolean), ['/home/box', '/home/chrome'])
  const from = appleBackend.normalize(['inspect', '-f', '{{json .Mounts}}', 'boathouse-box-a1'], { ...ok, stdout: JSON.stringify([{ configuration: { id: 'boathouse-box-a1', mounts: [{ destination: '/home/box' }, { source: '/Users/u/Tabs Restore/files/a1', destination: '/home/box/files' }] }, status: 'running' }]) })
  assert.deepEqual(JSON.parse(from.stdout), [{ Destination: '/home/box' }, { Source: '/Users/u/Tabs Restore/files/a1', Destination: '/home/box/files' }])
  const missing = appleBackend.normalize(['inspect', '-f', '{{.State.Running}}', 'nope'], { ...ok, code: 1, stderr: 'Error: container not found: nope' })
  assert.equal(missing.code, 1)
  assert.match(missing.stderr, /No such container/)
  const listed = appleBackend.normalize(
    ['ps', '--filter', 'label=boathouse.clone=1', '--format', '{{.Names}}'],
    { ...ok, stdout: JSON.stringify([
      { configuration: { id: 'boathouse-box-a', labels: { 'boathouse.clone': '1' } }, status: 'running' },
      { configuration: { id: 'other', labels: {} }, status: 'running' },
      { configuration: { id: 'boathouse-box-asleep', labels: { 'boathouse.clone': '1' } }, status: { state: 'stopped' } },
    ]) },
  )
  assert.equal(listed.stdout.trim(), 'boathouse-box-a')
})

test('apple management commands: delete, volume delete, ps via exec, no rename, host memory without the CLI', () => {
  assert.deepEqual(appleBackend.prepare(['rm', '-f', 'a', 'b']).args, ['delete', '-f', 'a', 'b'])
  assert.deepEqual(appleBackend.prepare(['volume', 'rm', '-f', 'v1', 'v2']).args, ['volume', 'delete', 'v1', 'v2'])
  assert.deepEqual(appleBackend.prepare(['top', 'boathouse-box-a', '-eo', 'args']).args, ['exec', 'boathouse-box-a', 'ps', '-eo', 'args'])
  assert.deepEqual(appleBackend.prepare(['image', 'inspect', '-f', '{{.Id}}', 'boathouse-box-display:4']).args, ['image', 'inspect', 'boathouse-box-display:4'])
  assert.deepEqual(appleBackend.prepare(['exec', '-i', '-u', 'chrome', 'boathouse-box-a', 'socat', '-', 'TCP:127.0.0.1:5900']).args, ['exec', '-i', '-u', 'chrome', 'boathouse-box-a', 'socat', '-', 'TCP:127.0.0.1:5900'])
  const top = appleBackend.normalize(['top', 'n', '-eo', 'args'], { ...ok, stdout: 'ARGS\nsleep infinity\nps -eo args\n' })
  assert.equal(top.stdout.trim(), 'ARGS\nsleep infinity')
  const info = appleBackend.prepare(['info', '--format', '{{.MemTotal}}'])
  assert.equal(info.args, undefined)
  assert.equal(info.reply?.code, 0)
  assert.ok(Number(info.reply?.stdout) > 0)
  const rename = appleBackend.prepare(['rename', 'old', 'new'])
  assert.equal(rename.reply?.code, 1)
  assert.match(rename.reply?.stderr ?? '', /not supported/)
})

/** Mock `container` CLI: records the translated argv and answers inspect with JSON. */
function mockContainer() {
  const calls: string[][] = []
  let exists = false
  const docker: DockerFn = async (args) => {
    calls.push(args)
    if (args[0] === 'inspect') {
      if (!exists) return { ...ok, code: 1, stderr: `Error: container not found: ${args[1]}` }
      return { ...ok, stdout: JSON.stringify([{ configuration: { id: args[1], image: { reference: 'img' }, mounts: [{ destination: '/home/box' }, { destination: '/home/chrome' }], labels: { 'boathouse.clone': '1' } }, status: { state: 'running', networks: [] } }]) }
    }
    if (args[0] === 'run') exists = true
    if (args[0] === 'list') return { ...ok, stdout: '[]' }
    if (args[0] === 'volume' && args[1] === 'inspect') return { ...ok, code: 1, stderr: 'volume not found' }
    return ok
  }
  return { calls, docker }
}

test('apple box: starts from the same volumes and image, execs through `container`, and does not publish the screen', async () => {
  const f = mockContainer()
  const box = createDockerBox('img', { lazyStart: true, backend: appleBackend, docker: f.docker, maxRunning: 2 })
  await box.exec('a1', 'true')
  const run = f.calls.find((c) => c[0] === 'run')!
  assert.ok(run)
  assert.equal(run.at(-3), 'img')
  assert.deepEqual(run.filter((_, i) => run[i - 1] === '-v'), ['boathouse-box-a1:/home/box', 'boathouse-box-a1-chrome:/home/chrome'])
  assert.ok(!run.includes('-p') && !run.includes('--publish'))
  assert.ok(!run.join(' ').includes('--security-opt'))
  assert.ok(f.calls.some((c) => c[0] === 'exec' && c.includes('true')))
  assert.ok(!f.calls.some((c) => c[0] === 'info'), 'memory cap is the host total, not a container info call')
  assert.equal(box.label('a1'), 'boathouse-box-a1')
})

test('choosing Apple containers persists in settings; the API refuses it while the CLI is missing', async () => {
  const saved = process.env.PATH
  const m = makeCtx(new FakeClaude([]))
  try {
    process.env.PATH = fs.mkdtempSync(path.join(os.tmpdir(), 'nocontainer-'))
    const app = createApp(m.ctx, 'tok')
    const put = (provider: string) => app.request('/api/capabilities/sandbox', { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ provider }) })
    assert.equal((await put('apple-container')).status, 400)
    assert.notEqual(m.ctx.settings.get().capabilities.sandbox, 'apple-container')
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'container-'))
    for (const name of ['container', 'docker']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n', { mode: 0o755 })
    process.env.PATH = bin
    assert.equal((await put('apple-container')).status, 200)
    assert.equal(m.ctx.settings.get().capabilities.sandbox, 'apple-container')
    assert.equal((await put('docker')).status, 200)
    assert.equal(m.ctx.settings.get().capabilities.sandbox, 'docker')
  } finally {
    process.env.PATH = saved
    m.cleanup()
  }
})

test('apple live view: RFB and CDP still ride `container exec` socat to the same loopback targets', async () => {
  const children: (EventEmitter & { args: string[] })[] = []
  const spawn = ((cmd: string, args: string[]) => {
    const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), args: [cmd, ...args], kill() { c.emit('close', 0) } })
    children.push(c)
    return c
  }) as never
  const box = { exec: async () => ({ output: '', exitCode: 0 }), state: async () => 'running' } as unknown as Sandbox
  const d = createDockerDisplay({ box, run: async () => ok, name: (i) => `box-${i}`, spawn, bin: 'container' })
  const view = await d.view('a')
  assert.equal(view.kind, 'rfb')
  if (view.kind !== 'rfb') return
  await view.open()
  await d.openPipe('a', 'cdp')
  assert.deepEqual(children[0]!.args, ['container', 'exec', '-i', 'box-a', 'socat', '-', 'TCP:127.0.0.1:5900'])
  assert.deepEqual(children[1]!.args, ['container', 'exec', '-i', '-u', 'chrome', 'box-a', 'socat', '-', 'UNIX-CONNECT:/home/chrome/run/cdp.sock'])
})

test('apple wake: a provision failure is surfaced to the caller, not swallowed into "Asleep"', async () => {
  const calls: string[][] = []
  const docker: DockerFn = async (args) => {
    calls.push(args)
    if (args[0] === 'inspect') return { ...ok, stdout: JSON.stringify([{ configuration: { id: args[1], image: { reference: 'img' }, mounts: [], labels: {} }, status: { state: 'stopped' } }]) }
    if (args[0] === 'ps' || args[0] === 'list') return { ...ok, stdout: '[]' }
    if (args[0] === 'exec' && args.some((a) => a.includes('box-provision'))) return { ...ok, code: 1, stderr: "chown: changing ownership of '/home/box/files': Operation not permitted" }
    return ok
  }
  const box = createDockerBox('img', { lazyStart: true, backend: appleBackend, docker, maxRunning: 2 })
  const d = createDockerDisplay({ box, run: docker, name: (i) => `boathouse-box-${i}` })
  await assert.rejects(() => d.ensure('a1'), /Could not prepare the computer: chown: changing ownership/)
  assert.deepEqual(calls.find((c) => c[0] === 'start'), ['start', 'boathouse-box-a1'])
})

test('apple image IDs: container and `image inspect` both report the image descriptor digest', () => {
  const digest = 'sha256:004efc'
  const c = appleBackend.normalize(['inspect', '-f', '{{.Image}}', 'n'], { ...ok, stdout: JSON.stringify([{ configuration: { image: { reference: 'x', descriptor: { digest } } }, status: 'running' }]) })
  const i = appleBackend.normalize(['image', 'inspect', '-f', '{{.Id}}', 'x'], { ...ok, stdout: JSON.stringify([{ configuration: { descriptor: { digest } } }]) })
  assert.equal(c.stdout, digest)
  assert.equal(i.stdout, digest)
})
