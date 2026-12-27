import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { BoxRuntimeInfo } from '@boathouse/protocol'
import type { CliResult } from './backend.js'
import { binDirs, cliEnv, findCli, spawnCli } from './backend.js'
import { boxContext, createImageBuilder, ROSETTA_HINT } from './image.js'
import { autoProvider, colimaMemoryGb, detect, effectiveSandbox, installPlan, LINUX_DOCKER_GROUP, LINUX_DOCKER_INSTALL, LINUX_DOCKER_START, runInstall, startRuntime, type Deps, type Exec } from './runtime.js'
import computer from './index.js'

const res = (code: number | null, combined = ''): CliResult => ({ stdout: '', stderr: '', combined, code })
/** Fake machine: `have` binaries exist, `up` runtimes answer; `calls` records every command. */
function fake(o: { have?: string[]; paths?: string[]; up?: () => string[]; run?: (cmd: string) => CliResult | undefined } = {}) {
  const calls: string[] = []
  let t = 0
  const exec: Exec = async (bin, args, eo) => {
    const cmd = [bin, ...args].join(' ')
    calls.push(cmd)
    const r = o.run?.(cmd)
    if (r) { if (eo?.onLine && r.combined) r.combined.split('\n').forEach(eo.onLine); return r }
    if (cmd === 'docker info') return res(o.up?.().includes('docker') ? 0 : 1)
    if (cmd === 'container system status') return res(o.up?.().includes('apple') ? 0 : 1)
    return res(0)
  }
  const d: Deps = { exec, find: (n) => (o.have ?? []).includes(n) ? `/x/${n}` : undefined, exists: (p) => (o.paths ?? []).includes(p), sleep: async (ms) => void (t += ms), now: () => t }
  return { d, calls }
}

test('detect: installed vs running, and the Docker flavor', async () => {
  let rs = await detect(fake({ have: ['docker', 'colima', 'container'], up: () => ['docker'] }).d)
  assert.deepEqual(rs.map((r) => [r.id, r.installed, r.running, r.flavor]), [['apple-container', true, false, undefined], ['docker', true, true, 'colima']])
  rs = await detect(fake({ have: ['docker'], paths: ['/Applications/Docker.app'] }).d)
  assert.equal(rs[1]!.flavor, 'docker-desktop'); assert.equal(rs[1]!.running, false)
  rs = await detect(fake({ have: ['docker', 'orb'] }).d)
  assert.equal(rs[1]!.flavor, 'orbstack')
  rs = await detect(fake().d)
  assert.deepEqual(rs.map((r) => [r.installed, r.running]), [[false, false], [false, false]])
})

test('startRuntime: the right command per runtime, then waits until it answers', async () => {
  const up = { docker: false }
  const m = fake({ up: () => (up.docker ? ['docker'] : []), run: (c) => (c.startsWith('colima start') ? (up.docker = true, res(0)) : undefined) })
  assert.equal(await startRuntime({ id: 'docker', label: 'Colima', installed: true, running: false, flavor: 'colima' }, m.d), undefined)
  assert.deepEqual(m.calls, [`colima start --memory ${colimaMemoryGb()}`, 'docker info'])
  const o = fake({ up: () => ['docker'] })
  await startRuntime({ id: 'docker', label: 'OrbStack', installed: true, running: false, flavor: 'orbstack' }, o.d)
  assert.equal(o.calls[0], 'open -a OrbStack')
  const a = fake({ up: () => ['apple'] })
  await startRuntime({ id: 'apple-container', label: 'Apple', installed: true, running: false }, a.d)
  assert.match(a.calls[0]!, /^container system start/)
})

test('startRuntime: failure text, timeout kill, never-up poll gives up, unknown docker explains', async () => {
  const f = fake({ run: (c) => (c.startsWith('colima start') ? res(1, 'a\nlima failed') : undefined) })
  assert.equal(await startRuntime({ id: 'docker', label: 'Colima', installed: true, running: false, flavor: 'colima' }, f.d), 'lima failed')
  const t = fake({ run: (c) => (c.startsWith('colima start') ? res(null) : undefined) })
  assert.match((await startRuntime({ id: 'docker', label: 'Colima', installed: true, running: false, flavor: 'colima' }, t.d))!, /too long/)
  const n = fake({ up: () => [] })
  assert.match((await startRuntime({ id: 'docker', label: 'OrbStack', installed: true, running: false, flavor: 'orbstack' }, n.d, 10_000))!, /too long/)
  assert.ok(n.calls.length < 10)
  assert.match((await startRuntime({ id: 'docker', label: 'Docker', installed: true, running: false }, fake().d))!, /Docker is installed but not running/)
})

test('install plan: brew picks Apple containers on Apple Silicon + macOS 26, else colima; no brew opens a download page', () => {
  assert.deepEqual(installPlan(fake({ have: ['brew'] }).d, 'arm64', 25).args, ['install', 'container'])
  assert.deepEqual(installPlan(fake({ have: ['brew'] }).d, 'arm64', 24).args, ['install', 'colima', 'docker'])
  assert.deepEqual(installPlan(fake({ have: ['brew'] }).d, 'x64', 25).args, ['install', 'colima', 'docker'])
  const dl = installPlan(fake().d, 'arm64', 25)
  assert.equal(dl.how, 'download'); assert.match(dl.args[0]!, /apple\/container\/releases/)
  assert.match(installPlan(fake().d, 'x64', 24).args[0]!, /orbstack\.dev/)
})

test('autoProvider: Apple only when the owner chose nothing and Docker is not installed', () => {
  const r = (a: boolean, d: boolean, dr = false): BoxRuntimeInfo[] => [{ id: 'apple-container', label: '', installed: a, running: false }, { id: 'docker', label: '', installed: d, running: dr }]
  assert.equal(autoProvider(r(true, false)), 'apple-container')
  assert.equal(autoProvider(r(true, true, true)), undefined)
  assert.equal(autoProvider(r(true, false), 'docker'), undefined)
  assert.equal(autoProvider(r(false, false)), undefined)
})

test('image builder: missing -> building -> ready, with progress and the last 40 lines', async () => {
  const lines = ['#1 [internal] load', '#5 [ 2/9] RUN apt-get', '#6 [stage-1  3/9] COPY', ...Array.from({ length: 60 }, (_, i) => `out ${i}`)]
  const calls: string[] = []
  const b = createImageBuilder({ tag: 't:3', context: () => '/ctx', exists: () => true, exec: async (bin, args, o) => {
    calls.push(`${bin} ${args.join(' ')}`)
    if (args[0] === 'image') return res(1)
    lines.forEach((l) => o?.onLine?.(l))
    assert.equal(b.get().state, 'building')
    return res(0)
  } })
  await b.ensure('docker')
  assert.deepEqual(calls, ['docker image inspect t:3', 'docker build -t t:3 /ctx'])
  const s = b.get()
  assert.equal(s.state, 'ready'); assert.equal(s.step, 3); assert.equal(s.steps, 9); assert.equal(s.lines.length, 40)
})

test('image builder: present image is ready without a build; force rebuilds; Step N/M parses; failure reports the last line', async () => {
  const calls: string[] = []
  const b = createImageBuilder({ context: () => '/c', exists: () => true, exec: async (bin, args, o) => { calls.push(`${bin} ${args[0]}`); if (bin === 'docker') return res(1); o?.onLine?.('Step 4/12 : RUN x'); return args[0] === 'build' ? res(2, 'x\nno space left') : res(0) } })
  await b.ensure('container')
  assert.deepEqual(calls, ['container image']); assert.equal(b.get().state, 'ready')
  await b.ensure('container', true)
  assert.equal(b.get().state, 'error'); assert.equal(b.get().error, 'no space left'); assert.equal(b.get().step, 4)
})

test('image builder (Apple): a failed build imports the image from Docker (save, then image load), progress in the lines', async () => {
  const calls: string[] = []
  let loaded = false
  const b = createImageBuilder({ tag: 't:2', context: () => '/c', exists: () => true, exec: async (bin, args, o) => {
    const cmd = `${bin} ${args.join(' ')}`.replace(/\S+image\.tar/, 'TAR')
    calls.push(cmd)
    if (cmd === 'container image inspect t:2') return res(loaded ? 0 : 1)
    if (cmd === 'container build -t t:2 /c') return res(100, 'E: Version 155 for chromium was not found')
    if (cmd === 'docker image inspect t:2') return res(0)
    if (cmd === 'docker save -o TAR t:2') { o?.onLine?.('saving'); return res(0) }
    if (cmd === 'container image load --input TAR') { loaded = true; return res(0) }
    return res(1)
  } })
  await b.ensure('container')
  assert.equal(b.get().state, 'ready')
  assert.deepEqual(calls.slice(-6), ['container build -t t:2 /c', 'container builder stop', 'docker image inspect t:2', 'docker save -o TAR t:2', 'container image load --input TAR', 'container image inspect t:2'])
  assert.ok(b.get().lines.some((l) => /Loading it into Apple containers/.test(l)))
})

test('image builder (Apple): the builder VM is stopped after a build; a Mac without Rosetta gets the two ways out, not the raw VZ error', async () => {
  const calls: string[] = []
  const good = createImageBuilder({ tag: 't:2', context: () => '/c', exists: () => true, exec: async (bin, args) => { calls.push(`${bin} ${args.join(' ')}`); return res(args[0] === 'image' ? 1 : 0) } })
  await good.ensure('container')
  assert.deepEqual(calls, ['container image inspect t:2', 'container build -t t:2 /c', 'container builder stop'])
  assert.equal(good.get().state, 'ready')
  // Apple's builder puts the platform in the step bracket.
  const steps = createImageBuilder({ context: () => '/c', exists: () => true, exec: async (_b, args, o) => { if (args[0] === 'build') o?.onLine?.('#18 [linux/arm64 13/14] RUN chmod 755 /usr/local/bin/box-display'); return res(args[0] === 'image' ? 1 : 0) } })
  await steps.ensure('container')
  assert.deepEqual([steps.get().step, steps.get().steps], [13, 14])
  // The text `container build` 1.8.0 printed on a Mac with no Rosetta (2026-12-21).
  const raw = 'Error: internalError: "failed to bootstrap container" (cause: "internalError: "failed to bootstrap container buildkit (cause: "unknown: "Error Domain=VZErrorDomain Code=2 "Rosetta is not installed" UserInfo={NSLocalizedFailure=Invalid virtual machine configuration., NSLocalizedFailureReason=Rosetta is not installed}"")"")'
  const b = createImageBuilder({ context: () => '/c', exists: () => true, exec: async (_b, args) => (args[0] === 'build' ? res(1, raw) : res(1)) })
  await b.ensure('container')
  assert.equal(b.get().state, 'error')
  assert.equal(b.get().error, ROSETTA_HINT)
  assert.match(ROSETTA_HINT, /rosetta = false/)
  // Docker never starts Apple's builder.
  const d: string[] = []
  await createImageBuilder({ context: () => '/c', exists: () => true, exec: async (bin, args) => { d.push(`${bin} ${args[0]}`); return res(args[0] === 'image' ? 1 : 0) } }).ensure('docker')
  assert.deepEqual(d, ['docker image', 'docker build'])
})

test('image builder (Apple): no Docker image to import leaves the build error; a failed load is an error too', async () => {
  const none = createImageBuilder({ context: () => '/c', exists: () => true, exec: async (_b, args) => (args[0] === 'build' ? res(1, 'x\nbuild broke') : res(1)) })
  await none.ensure('container')
  assert.equal(none.get().state, 'error'); assert.equal(none.get().error, 'build broke')
  const bad = createImageBuilder({ context: () => '/c', exists: () => true, exec: async (bin, args) => (bin === 'docker' && args[0] === 'image') || (bin === 'docker' && args[0] === 'save') ? res(0) : args[0] === 'build' ? res(1, 'build broke') : res(1, 'load broke') })
  await bad.ensure('container')
  assert.equal(bad.get().state, 'error'); assert.equal(bad.get().error, 'build broke')
})

test('image builder: concurrent callers share one build; a timeout is reported', async () => {
  let builds = 0
  const b = createImageBuilder({ context: () => '/c', exists: () => true, exec: async (_b, args) => { if (args[0] === 'build') { builds++; await new Promise((r) => setTimeout(r, 20)); return res(null) } return res(1) } })
  await Promise.all([b.ensure('docker'), b.ensure('docker'), b.ensure('docker')])
  assert.equal(builds, 1); assert.match(b.get().error!, /30 minutes/)
  const m = createImageBuilder({ context: () => '/nope', exists: () => false, exec: async () => res(1) })
  await m.ensure('docker'); assert.match(m.get().error!, /missing/)
})

test('build context: Resources when packaged, the source tree in dev', () => {
  assert.equal(boxContext({ BOATHOUSE_RESOURCES: '/App/Resources' }, '/x'), '/App/Resources/docker/box-display')
  const dev = boxContext({}, path.join(process.cwd(), 'src/plugins/computer'))
  assert.ok(fs.existsSync(path.join(dev, 'Dockerfile')), dev)
})

test('findCli: PATH first, then the extra bin dirs; BOATHOUSE_BIN_DIRS overrides; child PATH carries the extras', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-a-')), b = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-b-'))
  for (const d of [a, b]) fs.writeFileSync(path.join(d, 'zzcli'), '#!/bin/sh\n', { mode: 0o755 })
  const [pathEnv, dirs] = [process.env.PATH, process.env.BOATHOUSE_BIN_DIRS]
  try {
    process.env.PATH = a; process.env.BOATHOUSE_BIN_DIRS = b
    assert.equal(findCli('zzcli'), path.join(a, 'zzcli'))
    process.env.PATH = '/nonexistent'
    assert.equal(findCli('zzcli'), path.join(b, 'zzcli'))
    assert.deepEqual(binDirs(), [b]); assert.ok(cliEnv().PATH!.split(path.delimiter).includes(b))
    process.env.BOATHOUSE_BIN_DIRS = ''
    assert.equal(findCli('zzcli'), undefined)
    delete process.env.BOATHOUSE_BIN_DIRS
    assert.ok(binDirs().includes('/opt/homebrew/bin'))
  } finally {
    process.env.PATH = pathEnv
    if (dirs === undefined) delete process.env.BOATHOUSE_BIN_DIRS; else process.env.BOATHOUSE_BIN_DIRS = dirs
  }
})

test('sealed server: docker looks installed so box tools stay offered, other runtimes do not, and nothing can be spawned', () => {
  const was = process.env.BOATHOUSE_FAKE_PROVIDER
  try {
    process.env.BOATHOUSE_FAKE_PROVIDER = '1'
    assert.equal(findCli('docker'), 'docker')
    for (const n of ['colima', 'limactl', 'container']) assert.equal(findCli(n), undefined)
    assert.throws(() => spawnCli('docker', ['ps']), /sealed/)
  } finally { if (was === undefined) delete process.env.BOATHOUSE_FAKE_PROVIDER; else process.env.BOATHOUSE_FAKE_PROVIDER = was }
})

const linux = (f: ReturnType<typeof fake>) => ({ ...f.d, platform: 'linux' as const })

test('Linux: never calls a macOS helper; a missing Docker returns the Ubuntu install steps, a stopped one the systemctl command', async () => {
  const f = fake({ have: ['brew', 'colima', 'orb', 'open'], paths: ['/Applications/Docker.app'] })
  const plan = installPlan(linux(f), 'x64', 25)
  assert.equal(plan.how, 'manual'); assert.equal(plan.instructions, LINUX_DOCKER_INSTALL)
  assert.match(plan.instructions!, /apt-get install -y docker\.io[\s\S]*systemctl enable --now docker[\s\S]*usermod -aG docker/)
  assert.equal(await runInstall(plan, linux(f)), LINUX_DOCKER_INSTALL)
  const s = fake({ have: ['docker'], run: (c) => (c === 'docker info' ? res(1, 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?') : undefined) })
  const rs = await detect(linux(s))
  assert.deepEqual(rs.map((r) => [r.id, r.installed, r.running, r.flavor]), [['apple-container', false, false, undefined], ['docker', true, false, undefined]])
  assert.equal(await startRuntime(rs[1]!, linux(s)), LINUX_DOCKER_START)
  assert.match(LINUX_DOCKER_START, /sudo systemctl enable --now docker/)
  assert.deepEqual(s.calls.filter((c) => !c.startsWith('docker info')), [])
  assert.deepEqual(f.calls, [])
})

test('Linux: docker group problem is told apart from a stopped daemon; a running Docker is simply up', async () => {
  const g = fake({ have: ['docker'], run: (c) => (c === 'docker info' ? res(1, 'permission denied while trying to connect to the Docker daemon socket') : undefined) })
  const r = (await detect(linux(g)))[1]!
  assert.equal(await startRuntime(r, linux(g)), LINUX_DOCKER_GROUP)
  assert.match(LINUX_DOCKER_GROUP, /usermod -aG docker \$USER/)
  const up = fake({ have: ['docker'], up: () => ['docker'] })
  assert.equal(await startRuntime({ id: 'docker', label: 'Docker', installed: true, running: false }, linux(up)), undefined)
  assert.match((await startRuntime({ id: 'apple-container', label: 'Apple', installed: true, running: false }, linux(up)))!, /only run on a Mac/)
})

test('a saved apple-container setting runs on Docker off macOS and is left alone on a Mac', () => {
  assert.equal(effectiveSandbox('apple-container', 'linux'), 'docker')
  assert.equal(effectiveSandbox('apple-container', 'darwin'), 'apple-container')
  assert.equal(effectiveSandbox('docker', 'linux'), 'docker')
  const apple = computer.provides!.find((p) => p.id === 'apple-container')!
  const docker = computer.provides!.find((p) => p.id === 'docker')!
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-d-'))
  const [pathEnv, dirs, plat] = [process.env.PATH, process.env.BOATHOUSE_BIN_DIRS, Object.getOwnPropertyDescriptor(process, 'platform')!]
  try {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    process.env.PATH = dir; process.env.BOATHOUSE_BIN_DIRS = ''
    const ctx = {} as never
    const miss = apple.status!(ctx) as { state: string; hint?: string }
    assert.equal(miss.state, 'needs_connection'); assert.doesNotMatch(miss.hint!, /Apple/) // Docker's hint, not the Apple one
    fs.writeFileSync(path.join(dir, 'docker'), '#!/bin/sh\n', { mode: 0o755 }); process.env.PATH = `${dir}${path.delimiter}`
    assert.equal(apple.status!(ctx).state, 'ready'); assert.equal(docker.status!(ctx).state, 'ready')
  } finally {
    Object.defineProperty(process, 'platform', plat)
    process.env.PATH = pathEnv
    if (dirs === undefined) delete process.env.BOATHOUSE_BIN_DIRS; else process.env.BOATHOUSE_BIN_DIRS = dirs
  }
})
