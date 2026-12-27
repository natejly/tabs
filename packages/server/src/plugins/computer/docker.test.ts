import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sandboxContract } from '../../slots.contract.js'
import { bindMount, boxName, createDockerBox, DEFAULT_BOX_IMAGE, DISPLAY_BOX_IMAGE, HARDENING_FLAGS, resolveImage, type DockerFn } from './docker.js'
import { dockerBackend } from './backend.js'
import { ComputerOff } from './off.js'
import { waitFor } from '../../testutil.js'

/** Fake docker CLI: records calls; the container "exists" after `run`. */
function fakeDocker() {
  const calls: string[][] = []
  let exists = false
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'Error: No such object', code: 1 }
    if (args[0] === 'run') exists = true
    return ok
  }
  return { calls, docker }
}

test('H9: run flags are hardened, no env/host mounts; the box is never stopped on idle', async () => {
  const f = fakeDocker()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  await box.exec('a1', 'echo hi')
  const run = f.calls.find((c) => c[0] === 'run')!
  const joined = run.join(' ')
  for (const flag of ['--security-opt no-new-privileges', '--pids-limit 512', '--cap-drop ALL', '--cap-add CHOWN', '--cap-add SETUID', '--label boathouse.clone=1'])
    assert.ok(joined.includes(flag), flag)
  assert.equal(HARDENING_FLAGS.length, 20)
  assert.ok(!joined.includes('--cap-add SYS_ADMIN') && !joined.includes('--cap-add NET_RAW') && !joined.includes('--privileged'))
  assert.ok(run.includes('--init')) // PID 1 reaps
  assert.ok(!run.includes('-e') && !run.includes('--env') && !run.includes('--privileged'))
  assert.deepEqual(run.filter((_, i) => run[i - 1] === '-v'), ['boathouse-box-a1:/home/box', 'boathouse-box-a1-chrome:/home/chrome']) // only named volumes
  assert.ok(!f.calls.some((c) => c[0] === 'stop'))
  await new Promise((r) => setTimeout(r, 120))
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [])
})

test('stop: stops the box, keeps the volumes', async () => {
  const f = fakeDocker()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  await box.exec('a1', 'echo hi')
  await box.stop!('a1')
  await new Promise((r) => setTimeout(r, 120))
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [['stop', 'boathouse-box-a1']])
  assert.ok(!f.calls.some((c) => c[0] === 'volume' && c[1] === 'rm'))
})

/** Fake docker where `others` are already running; `busy` names run a real command. */
function capDocker(others: string[], busy: string[]) {
  const calls: string[][] = []
  const ok = { stdout: '', stderr: '', combined: '', code: 0 }
  const docker: DockerFn = async (args) => {
    calls.push(args)
    if (args[0] === 'inspect') return { ...ok, stderr: 'Error: No such object', code: 1 }
    if (args[0] === 'ps') return { ...ok, stdout: others.join('\n') + '\n' }
    if (args[0] === 'top') return { ...ok, stdout: `ARGS\nsleep infinity\n${busy.includes(args[1]!) ? 'node build.js\n' : ''}` }
    return ok
  }
  return { calls, docker }
}

test('cap: starting past the limit stops the idle box, not the busy one', async () => {
  const f = capDocker(['boathouse-box-x1', 'boathouse-box-x2'], ['boathouse-box-x1'])
  await createDockerBox('img', { lazyStart: true, docker: f.docker, maxRunning: 2 }).exec('a1', 'true')
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [['stop', 'boathouse-box-x2']])
  assert.ok(f.calls.some((c) => c[0] === 'run'))
})

test('cap: more boxes than the limit evicts idle ones until under it', async () => {
  const f = capDocker(['boathouse-box-x1', 'boathouse-box-x2', 'boathouse-box-x3'], [])
  await createDockerBox('img', { lazyStart: true, docker: f.docker, maxRunning: 1 }).exec('a1', 'true')
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [['stop', 'boathouse-box-x1'], ['stop', 'boathouse-box-x2'], ['stop', 'boathouse-box-x3']])
  assert.ok(f.calls.some((c) => c[0] === 'run'))
})

test('cap: every other box busy rejects the start and runs nothing', async () => {
  const f = capDocker(['boathouse-box-x1', 'boathouse-box-x2'], ['boathouse-box-x1', 'boathouse-box-x2'])
  await assert.rejects(createDockerBox('img', { lazyStart: true, docker: f.docker, maxRunning: 2 }).exec('a1', 'true'), /desktops are running \(limit 2\)/)
  assert.ok(!f.calls.some((c) => c[0] === 'run' || c[0] === 'stop'))
})

test('cap: nothing running means nothing evicted, and the limit is sized from docker info', async () => {
  const f = fakeDocker()
  await createDockerBox('img', { lazyStart: true, docker: f.docker }).exec('a1', 'true')
  assert.ok(f.calls.some((c) => c[0] === 'run') && !f.calls.some((c) => c[0] === 'stop'))
})

test('resolveImage: explicit override, then the local display image, then the node fallback; new boxes get --shm-size', async () => {
  const has = (built: boolean): DockerFn => async (a) => ({ stdout: '', stderr: '', combined: '', code: a[0] === 'image' && built ? 0 : 1 })
  assert.equal(await resolveImage('my:img', has(true)), 'my:img')
  assert.equal(await resolveImage(DEFAULT_BOX_IMAGE, has(true)), DISPLAY_BOX_IMAGE)
  assert.equal(await resolveImage(DEFAULT_BOX_IMAGE, has(false)), DEFAULT_BOX_IMAGE)
  assert.equal(await resolveImage(DEFAULT_BOX_IMAGE, async () => { throw new Error('no docker') }), DEFAULT_BOX_IMAGE)
  const f = fakeDocker()
  await createDockerBox(DEFAULT_BOX_IMAGE, { lazyStart: true, docker: f.docker }).exec('a2', 'true')
  const run = f.calls.find((c) => c[0] === 'run')!
  assert.deepEqual(run.slice(run.indexOf('--shm-size'), run.indexOf('--shm-size') + 2), ['--shm-size', '512m'])
})

/** Fake docker with an in-memory file map: enough for the Sandbox contract (no spawn). */
function fileDocker(): DockerFn {
  let exists = false
  const files = new Map<string, string>()
  const ok = { stdout: '', stderr: '', combined: '', code: 0 }
  return async (args, o) => {
    if (args[0] === 'inspect') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'Error: No such object', code: 1 }
    if (args[0] === 'run') exists = true
    if (args[0] === 'rm') exists = false
    if (args[0] !== 'exec') return ok
    if (args[1] === '-i') {
      const [, , , ...tail] = args
      const [cmd, ...rest] = tail[0] === 'timeout' ? tail.slice(4) : tail // file ops run under `timeout -k 5 60`
      if (cmd === 'cat' || cmd === 'head') return { ...ok, stdout: files.get(rest[rest.length - 1]!) ?? '' }
      if (cmd === 'sh') return (files.set(rest[rest.length - 1]!, o?.input ?? ''), ok)
      if (cmd === 'ls') {
        const dir = rest[rest.length - 1]!
        const out = [...files.keys()].filter((f) => f.slice(0, f.lastIndexOf('/')) === dir).map((f) => `-rw-r--r-- 1 box box 0 Jan 1 ${f.slice(f.lastIndexOf('/') + 1)}`).join('\n')
        return { ...ok, stdout: out }
      }
      return ok
    }
    const command = args[args.length - 1]!
    if (o?.signal?.aborted) return { ...ok, code: 137 }
    const out = `${command}\n`
    o?.onChunk?.(out)
    const m = /^exit (\d+)/.exec(command)
    return { ...ok, stdout: out, combined: out, code: m ? Number(m[1]) : 0 }
  }
}
sandboxContract('docker', () => ({ ...createDockerBox('img', { lazyStart: true, docker: fileDocker() }), spawn: undefined })) // spawn needs the real docker CLI


test('files folder: a new box mounts the Bot folder at ~/files; an older box without the mount is replaced once, its volume kept', async () => {
  const calls: string[][] = []
  let mounts = '/home/box ', exists = true
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'No such object', code: 1 }
    if (args[0] === 'inspect') return { ...ok, stdout: mounts }
    if (args[0] === 'rm') exists = false
    if (args[0] === 'run') { exists = true; mounts = '/home/box /home/box/files ' }
    return ok
  }
  const box = createDockerBox('img', { lazyStart: true, docker, mounts: (id) => [{ host: `/data/bots/${id}/files`, dest: '/home/box/files' }] })
  await box.exec('a1', 'ls')
  const run = calls.find((c) => c[0] === 'run')!
  assert.deepEqual(run.filter((_, i) => run[i - 1] === '-v'), ['boathouse-box-a1:/home/box', 'boathouse-box-a1-chrome:/home/chrome'])
  assert.deepEqual(run.filter((_, i) => run[i - 1] === '--mount'), ['type=bind,source=/data/bots/a1/files,target=/home/box/files'])
  assert.ok(calls.some((c) => c[0] === 'rm' && c.includes('boathouse-box-a1')) && !calls.some((c) => c[0] === 'volume' && c[1] === 'rm'), 'the old box goes, the volume stays')
  const runs = calls.filter((c) => c[0] === 'run').length
  await box.exec('a1', 'ls')
  assert.equal(calls.filter((c) => c[0] === 'run').length, runs, 'checked once per run, not on every call')
})

test('files folder: an old running box with something running in it is not replaced; the output says so, and it is replaced once idle', async () => {
  const calls: string[][] = []
  let mounts = '/home/box ', exists = true, procs = 'ARGS\nsleep infinity\nnode server.js\n'
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: 'out', code: 0 }
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'No such object', code: 1 }
    if (args[0] === 'inspect') return { ...ok, stdout: mounts }
    if (args[0] === 'top') return { ...ok, stdout: procs }
    if (args[0] === 'rm') exists = false
    if (args[0] === 'run') { exists = true; mounts = '/home/box /home/box/files ' }
    return ok
  }
  const box = createDockerBox('img', { lazyStart: true, docker, mounts: (id) => [{ host: `/data/bots/${id}/files`, dest: '/home/box/files' }] })
  const r = await box.exec('a1', 'ls')
  assert.ok(!calls.some((c) => c[0] === 'rm' || c[0] === 'run'), 'a process is running: nothing is killed')
  assert.match(r.output, /notice: this computer will be rebuilt/)
  procs = 'ARGS\nsleep infinity\n'
  const r2 = await box.exec('a1', 'ls')
  assert.ok(calls.some((c) => c[0] === 'rm') && calls.some((c) => c[0] === 'run'), 'idle now: replaced')
  assert.doesNotMatch(r2.output, /notice/)
})

/** One Docker shared by servers on different data folders. It keeps each container's mounts, as the real one does; `shown` is how it names a host folder. */
function sharedDocker(shown = (host: string) => host) {
  const boxes = new Map<string, { on: boolean; mounts: { Type: string; Source: string; Destination: string }[] }>()
  let procs = 'ARGS\nsleep infinity\n'
  const calls: string[][] = []
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }, name = args.find((a) => boxes.has(a)), b = name ? boxes.get(name) : undefined
    if (args[0] === 'inspect') {
      if (!b) return { ...ok, stderr: 'No such object', code: 1 }
      if (args[2] === '{{.State.Running}}') return { ...ok, stdout: String(b.on) }
      if (args[2] === '{{json .Mounts}}') return { ...ok, stdout: JSON.stringify(b.mounts) }
      return { ...ok, stdout: b.mounts.map((m) => `${m.Destination} `).join('') }
    }
    if (args[0] === 'top') return { ...ok, stdout: procs }
    if (args[0] === 'rm' && name) boxes.delete(name)
    if (args[0] === 'stop' && b) b.on = false
    if (args[0] === 'start' && b) b.on = true
    if (args[0] === 'run') boxes.set(args[args.indexOf('--name') + 1]!, { on: true, mounts: [{ Type: 'volume', Source: '/var/lib/docker/volumes/boathouse-box-a1/_data', Destination: '/home/box' }, ...args.filter((_, i) => args[i - 1] === '--mount').map((m) => ({ Type: 'bind', Source: shown(/source=([^,]+)/.exec(m)![1]!), Destination: /target=([^,]+)/.exec(m)![1]! }))] })
    return ok
  }
  const at = (root: string, lazyStart = false) => createDockerBox('img', { lazyStart, docker, mounts: (id) => [{ host: `${root}/files/${id}/files`, dest: '/home/box/files' }] })
  return { at, calls, runs: (p: string) => { procs = `ARGS\nsleep infinity\n${p}\n` }, files: () => boxes.get('boathouse-box-a1')?.mounts.find((m) => m.Destination === '/home/box/files')?.Source, made: () => calls.filter((c) => c[0] === 'run').length }
}

test('files folder: a box made while another data folder was in use is made again on this one, there and back', async () => {
  const d = sharedDocker(), OLD = '/home/u/.boathouse', NEW = '/home/u/Tabs Restore 2026-12-20' // the restored folder's name has spaces
  await d.at(OLD).start!('a1')
  await d.at(OLD).stop!('a1')
  assert.equal(d.files(), `${OLD}/files/a1/files`)

  const after = d.at(NEW)
  assert.equal(await after.state('a1'), 'stopped')
  await after.start!('a1')
  assert.equal(d.files(), `${NEW}/files/a1/files`, 'its files are the ones of the data in use')
  assert.ok(!d.calls.some((c) => c[0] === 'volume' && c[1] === 'rm'), 'the home volume stays')
  assert.equal(await after.state('a1'), 'running')
  await after.stop!('a1')
  await after.start!('a1')
  assert.equal(d.made(), 2, 'a box that is on the right folder is only started')

  const back = d.at(OLD)
  await back.start!('a1')
  assert.equal(d.files(), `${OLD}/files/a1/files`)
})

test('files folder: a box still running on another data folder is off for a Bot, whatever runs in it, and the owner\'s Start makes it again', async () => {
  const d = sharedDocker()
  await d.at('/data/old').start!('a1')
  d.runs('node build.js')
  const box = d.at('/data/new'), before = d.calls.length
  await assert.rejects(box.exec('a1', 'rm -rf ~/files/x'), ComputerOff)
  assert.ok(!d.calls.slice(before).some((c) => c[0] === 'exec' || c[0] === 'rm' || c[0] === 'run'), 'nothing ran in it, and a Bot does not replace it')
  assert.equal(await box.state('a1'), 'stopped', 'so the owner is offered Start')
  await box.start!('a1')
  assert.equal(d.files(), '/data/new/files/a1/files')
  assert.equal(await box.state('a1'), 'running')
  await box.exec('a1', 'ls')
  assert.ok(d.calls.at(-1)!.includes('ls'))
})

test('files folder: a box is kept when its folder is the same under Docker Desktop\'s own name for it, or cannot be told', async () => {
  const d = sharedDocker((h) => `/host_mnt${h}`)
  await d.at('/Users/u/.boathouse').start!('a1')
  const box = d.at('/Users/u/.boathouse')
  assert.equal(await box.state('a1'), 'running')
  await box.start!('a1')
  assert.equal(d.made(), 1)
  const { docker } = fakeDocker() // answers no mounts
  const mounts = () => [{ host: '/data/x', dest: '/home/box/files' }]
  await docker(['run'])
  assert.equal(await createDockerBox('img', { docker, mounts }).state('a1'), 'running')
})

test('docker sandbox: label is the container name', () => {
  assert.equal(createDockerBox('img', { lazyStart: true, docker: fileDocker() }).label('a1'), boxName('a1'))
})

test('isolation: with box-provision in the image the Bot runs as `box`, only server code as `chrome`; an image without it runs as before; an old display image is replaced', async () => {
  const calls: string[][] = []
  let image = 'boathouse-box-display:1', exists = true, provision = 0
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'image') return ok
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'No such object', code: 1 }
    if (args[0] === 'inspect') return { ...ok, stdout: image }
    if (args[0] === 'top') return { ...ok, stdout: 'ARGS\nsleep infinity\n' }
    if (args[0] === 'rm') exists = false
    if (args[0] === 'run') { exists = true; image = DISPLAY_BOX_IMAGE }
    if (args[0] === 'exec' && /box-provision && .*echo isolated$/.test(args.at(-1)!)) return image === DISPLAY_BOX_IMAGE ? (provision++, { ...ok, stdout: 'isolated\n' }) : { ...ok, code: 3 }
    return ok
  }
  const box = createDockerBox(DEFAULT_BOX_IMAGE, { lazyStart: true, docker })
  await box.exec('a1', 'ls', { as: 'screen' })
  assert.ok(calls.some((c) => c[0] === 'rm'), 'the box made from display image 1 is replaced')
  assert.ok(calls.some((c) => c[0] === 'exec' && c.includes('-u') && c[c.indexOf('-u') + 1] === 'root' && c.includes('sh')), 'prepared as root')
  const ex = (cmd: string) => calls.filter((c) => c[0] === 'exec' && c.includes('bash') && c[c.length - 1] === cmd).at(-1)!
  await box.exec('a1', 'whoami')
  assert.deepEqual(ex('whoami').slice(0, 3), ['exec', '-u', 'box'])
  assert.deepEqual(ex('ls').slice(0, 3), ['exec', '-u', 'chrome'])
  await box.readFile('a1', '~/x')
  assert.ok(calls.some((c) => c.includes('head') && c.at(-1) === '/home/box/x'), 'a ~/ read path is normalised like the write path')
  await box.readFile('a1', '/home/box/x'); await box.writeFile('a1', '/home/box/y', 'z'); await box.list('a1', '/home/box')
  for (const c of calls.filter((c) => c[0] === 'exec' && c[1] === '-i')) assert.deepEqual(c.slice(2, 4), ['-u', 'box'], `file tools run as box: ${c.join(' ')}`)
  const prov = calls.find((c) => c[0] === 'exec' && c.at(-1)!.includes('box-provision'))!.at(-1)!
  assert.ok(prov.startsWith('command -v box-provision >/dev/null || exit 3; '), 'plain image still exits 3 before the chown')
  assert.ok(prov.indexOf('-xdev -mindepth 1 -type d -exec mountpoint -q {} \\; -prune -o -exec chown -h box:box {} +') > 0 && prov.indexOf('chown') < prov.indexOf('; box-provision'), 'mounts pruned, chown before box-provision')
  assert.equal(provision, 1, 'prepared once per start, not per call')
  assert.equal(await box.isolated!('a1'), true)
  await box.reset('a1')
  assert.ok(calls.some((c) => c[0] === 'volume' && c.includes('boathouse-box-a1-chrome')), 'the browser volume goes with the Bot')

  const plain = fakeDocker()
  const b2 = createDockerBox('img', { lazyStart: true, docker: plain.docker })
  await b2.exec('p1', 'ls', { as: 'screen' })
  assert.ok(!plain.calls.some((c) => c.includes('-u') && c[c.indexOf('-u') + 1] !== 'root'), 'no users to switch to')
  assert.equal(await b2.isolated!('p1'), false)
})

test('an existing grokbot-box container is renamed and not recreated', async () => {
  const calls: string[][] = []
  const names = new Set(['grokbot-box-a1'])
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return names.has(args.at(-1)!) ? { ...ok, stdout: 'false\n' } : { ...ok, code: 1, stderr: 'No such object' }
    if (args[0] === 'rename') { names.delete(args[1]!); names.add(args[2]!); return ok }
    if (args[0] === 'volume') return { ...ok, code: 1, stderr: 'no such volume' }
    return ok
  }
  await createDockerBox('img', { lazyStart: true, docker }).exec('a1', 'true')
  assert.ok(calls.some((c) => c[0] === 'rename' && c[1] === 'grokbot-box-a1' && c[2] === 'boathouse-box-a1'))
  assert.ok(calls.some((c) => c[0] === 'start' && c[1] === 'boathouse-box-a1'))
  assert.ok(!calls.some((c) => c[0] === 'run'))
})

test('boxPath: the browser profile (old and new location) can never be copied out', async () => {
  const { boxPath } = await import('./docker.js')
  for (const p of ['/home/chrome/.chrome-profile/Default/Cookies', '.chrome-profile/Default/Cookies', '~/.chrome-profile', '/home/box/.chrome-profile/../.chrome-profile/Default', '/home/chrome']) assert.throws(() => boxPath(p), /browser|outside/, p)
  assert.equal(boxPath('/home/box/.chrome-profile2/x'), '/home/box/.chrome-profile2/x')
})

test('a box that fell back to the plain node image is replaced once the display image exists', async () => {
  const calls: string[][] = []
  let exists = true
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'No such object', code: 1 }
    if (args[0] === 'inspect') return { ...ok, stdout: DEFAULT_BOX_IMAGE }
    if (args[0] === 'top') return { ...ok, stdout: 'ARGS\nsleep infinity\n' }
    if (args[0] === 'rm') exists = false
    if (args[0] === 'run') exists = true
    return ok
  }
  await createDockerBox(DEFAULT_BOX_IMAGE, { lazyStart: true, docker }).exec('a9', 'true')
  assert.ok(calls.some((c) => c[0] === 'rm'), 'plain-image box replaced')
  assert.ok(calls.some((c) => c[0] === 'run' && c.includes(DISPLAY_BOX_IMAGE)), 'recreated from the display image')
})

test('adoptRunning: boxes already running at server start are not stopped', async () => {
  const calls: string[][] = []
  const docker: DockerFn = async (args) => {
    calls.push(args)
    return { stdout: args[0] === 'ps' && args[2] === 'label=boathouse.clone=1' ? 'boathouse-box-a1\nboathouse-box-a2\nother\n' : '', stderr: '', combined: '', code: 0 }
  }
  const box = createDockerBox('img', { lazyStart: true, docker })
  await box.adoptRunning!()
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(calls.filter((c) => c[0] === 'stop'), [])
})

test('same tag, different image ID (the image was rebuilt): an idle box is replaced, volumes kept; same ID is left alone', async () => {
  for (const [boxImg, replaced] of [['sha256:old', true], ['sha256:new', false]] as const) {
    const calls: string[][] = []
    let exists = true
    const docker: DockerFn = async (args) => {
      calls.push(args)
      const ok = { stdout: '', stderr: '', combined: '', code: 0 }
      if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'No such object', code: 1 }
      if (args[0] === 'inspect' && args[2] === '{{.Config.Image}}') return { ...ok, stdout: DISPLAY_BOX_IMAGE }
      if (args[0] === 'inspect' && args[2] === '{{.Image}}') return { ...ok, stdout: boxImg }
      if (args[0] === 'image' && args[1] === 'inspect') return { ...ok, stdout: 'sha256:new' }
      if (args[0] === 'top') return { ...ok, stdout: 'ARGS\nsleep infinity\n' }
      if (args[0] === 'rm') exists = false
      if (args[0] === 'run') exists = true
      return ok
    }
    await createDockerBox(DISPLAY_BOX_IMAGE, { lazyStart: true, docker }).exec('a8', 'true')
    assert.equal(calls.some((c) => c[0] === 'rm'), replaced)
    assert.ok(!calls.some((c) => c[0] === 'volume' && c[1] === 'rm'))
  }
})

/** Fake docker for idle-stop tests: `procs` is what `top` lists besides the idle sleep. */
function idleDocker(procs: () => string, mem = String(16 * 1024 ** 3)) {
  const calls: string[][] = []
  const ok = { stdout: '', stderr: '', combined: '', code: 0 }
  const docker: DockerFn = async (args) => {
    calls.push(args)
    if (args[0] === 'inspect') return { ...ok, stdout: 'true' }
    if (args[0] === 'top') return { ...ok, stdout: `ARGS\nsleep infinity\n${procs()}` }
    if (args[0] === 'info') return { ...ok, stdout: mem }
    return ok
  }
  return { calls, docker }
}
const BROWSER = '/usr/bin/chromium --no-sandbox --remote-debugging-pipe\n/usr/lib/chromium/chromium --type=renderer --lang=en\n/usr/lib/chromium/chrome_crashpad_handler --monitor-self\nnode /usr/local/bin/box-cdp-broker\n'
const SCREEN = 'Xvfb :1 -screen 0 1280x800x24 -nolisten tcp -ac\nopenbox\ntint2 -c /etc/xdg/tint2/tint2rc\nx11vnc -display :1 -localhost\n'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('idle stop: a box with only sleep and screen daemons stops after idleMs; tmux, a viewer pipe or a call keeps it', async () => {
  let procs = SCREEN + 'tmux new-session -d claude\n'
  const f = idleDocker(() => procs)
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker, idleMs: 40 })
  await box.exec('a1', 'true')
  await wait(120)
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [], 'tmux keeps it running')
  procs = SCREEN + 'socat - TCP:127.0.0.1:5900\n'
  await wait(100)
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [], 'an open viewer pipe keeps it running')
  procs = SCREEN
  await wait(100)
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [['stop', 'boathouse-box-a1']])
})

test("idle stop: a preview's peek caught in the act does not keep the box; a call that comes in between the two looks does", async () => {
  const PEEK = 'sh -c f=$(mktemp /tmp/s.XXXXXX.png) && scrot -o "$f"\nscrot -o /tmp/s.a.png\n'
  const stops = (f: ReturnType<typeof idleDocker>) => f.calls.filter((c) => c[0] === 'stop').length
  const looks: number[] = []
  const f = idleDocker(() => SCREEN + (looks.push(Date.now()) === 1 ? PEEK : ''))
  await createDockerBox('img', { lazyStart: true, docker: f.docker, idleMs: 1500 }).exec('a1', 'true')
  await waitFor(() => stops(f) === 1)
  assert.equal(looks.length, 2)
  assert.ok(looks[1]! - looks[0]! < 1490, 'the second look comes soon, not a whole idle time later')
  let seen = 0
  const g = idleDocker(() => (seen++ === 0 ? (void box.exec('a1', 'true'), SCREEN + PEEK) : SCREEN))
  const box = createDockerBox('img', { lazyStart: true, docker: g.docker, idleMs: 100 })
  await box.exec('a1', 'true')
  await waitFor(() => stops(g) === 1)
  assert.equal(seen, 3, 'the second look found it quiet but used, so it waited out another idle time')
})

/** Boxes by name for the peek tests: a look at `peeked` catches a preview's peek the first time only; `busy` really works. */
function peekDocker(names: string[], peeked: string[], busy: string[]) {
  const f = capDocker(names, busy), looks = new Map<string, number>()
  const docker: DockerFn = async (a, o) => {
    const r = await f.docker(a, o)
    if (a[0] !== 'top') return r
    const n = (looks.get(a[1]!) ?? 0) + 1
    looks.set(a[1]!, n)
    return peeked.includes(a[1]!) && n === 1 ? { ...r, stdout: `${r.stdout}sh -c f=$(mktemp /tmp/s.XXXXXX.png) && scrot -o "$f"\nxdotool getdisplaygeometry\n` } : r
  }
  return { calls: f.calls, docker, stopped: () => f.calls.filter((c) => c[0] === 'stop').map((c) => c[1]) }
}

test("app quit: a box a preview is peeking at stops like an idle one, the idle one first (a quit has 3 s); a busy one is left to finish", async () => {
  const f = peekDocker(['boathouse-box-x1', 'boathouse-box-x2', 'boathouse-box-x3'], ['boathouse-box-x1'], ['boathouse-box-x2'])
  await createDockerBox('img', { lazyStart: true, docker: f.docker, idleMs: 200 }).stopIdle!()
  assert.deepEqual(f.stopped(), ['boathouse-box-x3', 'boathouse-box-x1'])
})

test("cap: a preview's peek does not keep an idle box from making room; a busy box still does", async () => {
  const f = peekDocker(['boathouse-box-x1', 'boathouse-box-x2'], ['boathouse-box-x1'], ['boathouse-box-x2'])
  await createDockerBox('img', { lazyStart: true, docker: f.docker, maxRunning: 2, idleMs: 200 }).exec('a1', 'true')
  assert.deepEqual(f.stopped(), ['boathouse-box-x1'])
  assert.ok(f.calls.some((c) => c[0] === 'run'), 'the start went through')
})

test('cap: a box put to use while an earlier one was waited out or stopped is not stopped on an old look', async () => {
  const [X1, X2] = ['boathouse-box-x1', 'boathouse-box-x2'] as const
  // The job in x2 begins right after x2's own first look (x1 is busy, so it is waited out), or while x1 is being stopped.
  for (const c of [{ busy: [X1], max: 2, begins: ['top', X2], stopped: [] }, { busy: [], max: 1, begins: ['stop', X1], stopped: [X1] }] as { busy: string[]; max: number; begins: string[]; stopped: string[] }[]) {
    const f = capDocker([X1, X2], c.busy)
    const docker: DockerFn = async (a, o) => {
      const r = await f.docker(a, o)
      if (a[0] === c.begins[0] && a[1] === c.begins[1]) c.busy.push(X2)
      return r
    }
    await assert.rejects(createDockerBox('img', { lazyStart: true, docker, maxRunning: c.max, idleMs: 200 }).exec('a1', 'true'), /desktops are running/)
    assert.deepEqual(f.calls.filter((x) => x[0] === 'stop').map((x) => x[1]), c.stopped)
  }
})

test('idle stop: stop() and reset() clear the timer; adoptRunning arms it', async () => {
  const f = idleDocker(() => SCREEN)
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker, idleMs: 40 })
  await box.exec('a1', 'true')
  await box.stop!('a1')
  await wait(120)
  assert.equal(f.calls.filter((c) => c[0] === 'stop').length, 1, 'only the explicit stop')
  const g = idleDocker(() => SCREEN)
  const d: DockerFn = async (args) => (args[0] === 'ps' && args[2] === 'label=boathouse.clone=1' ? { stdout: 'boathouse-box-a2\n', stderr: '', combined: '', code: 0 } : g.docker(args))
  await createDockerBox('img', { lazyStart: true, docker: d, idleMs: 40 }).adoptRunning!()
  await wait(120)
  assert.deepEqual(g.calls.filter((c) => c[0] === 'stop'), [['stop', 'boathouse-box-a2']])
})

test('cap: a display box (screen daemons only) is evictable', async () => {
  const f = capDocker(['x1', 'x2'].map((n) => `boathouse-box-${n}`), [])
  const d: DockerFn = async (args) => (args[0] === 'top' ? { stdout: `ARGS\nsleep infinity\n${SCREEN}`, stderr: '', combined: '', code: 0 } : f.docker(args))
  await createDockerBox('img', { lazyStart: true, docker: d, maxRunning: 2 }).exec('a1', 'true')
  assert.equal(f.calls.filter((c) => c[0] === 'stop').length, 1)
})

test('idle stop: chromium, its children and the CDP broker are screen daemons; a socat pipe keeps the box', async () => {
  let procs = SCREEN + BROWSER
  const f = idleDocker(() => procs)
  await createDockerBox('img', { lazyStart: true, docker: f.docker, idleMs: 40 }).exec('a1', 'true')
  procs = SCREEN + BROWSER + 'socat - UNIX-CONNECT:/home/chrome/run/cdp.sock\n'
  await wait(120)
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [])
  procs = SCREEN + BROWSER
  await wait(100)
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [['stop', 'boathouse-box-a1']])
})

test('cap: Docker keeps mem / 2.5 GB (a shared VM), Apple containers budget 40% of the host', async () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `boathouse-box-x${i}`)
  const limit = async (backend: typeof dockerBackend | undefined, gb: number, n: number) => {
    const f = idleDocker(() => 'node build.js\n', String(gb * 1024 ** 3))
    const d: DockerFn = async (args) => (args[0] === 'ps' ? { stdout: names(n).join('\n') + '\n', stderr: '', combined: '', code: 0 } : args[0] === 'inspect' ? { stdout: '', stderr: 'No such object', combined: '', code: 1 } : f.docker(args))
    return createDockerBox('img', { lazyStart: true, docker: d, backend }).exec('a1', 'true').then(() => 'ok', (e: Error) => /limit (\d+)/.exec(e.message)![1])
  }
  assert.equal(await limit(undefined, 8, 3), '3') // Colima 8 GB: 3 boxes, not 1
  assert.equal(await limit(undefined, 8, 2), 'ok')
  const apple = { ...dockerBackend, kind: 'apple-container' as const } // Apple's `info` is the host's memory; the fake feeds it through docker's prepare
  assert.equal(await limit(apple, 16, 2), '2')
  assert.equal(await limit(apple, 16, 1), 'ok')
})

test('bind mounts are one --mount option: a colon stays in the path, a comma or quote cannot add options', () => {
  assert.deepEqual(bindMount('/data/a:ro/files', '/home/box/files'), ['--mount', 'type=bind,source=/data/a:ro/files,target=/home/box/files'])
  for (const bad of ['/data/a,readonly=false', '/data/"x', '/data/a\nb', 'relative/path', '']) assert.throws(() => bindMount(bad, '/home/box/f'), /Cannot mount/, bad)
  assert.throws(() => bindMount('/data/a', '/home/box/f,type=volume'), /Cannot mount/)
})

test('a box whose image has no box-provision is refused, never run as root; the plain node fallback runs without the browser volume', async () => {
  const mk = (image: string) => {
    const calls: string[][] = []
    const docker: DockerFn = async (args) => {
      calls.push(args)
      const ok = { stdout: '', stderr: '', combined: '', code: 0 }
      if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return { ...ok, stderr: 'No such object', code: 1 }
      if (args[0] === 'image' && args[1] === 'inspect' && image === DEFAULT_BOX_IMAGE && args[3] !== DEFAULT_BOX_IMAGE) return { ...ok, code: 1 } // the display image was never built
      if (args[0] === 'exec' && args.includes('-u') && args.includes('root') && args.some((a) => a.includes('box-provision'))) return { ...ok, code: 3 }
      return ok
    }
    return { calls, box: createDockerBox(image, { lazyStart: true, docker }) }
  }
  const a = mk('boathouse-box-display:9')
  await assert.rejects(() => a.box.exec('a1', 'id'), /box-provision/)
  const b = mk(DEFAULT_BOX_IMAGE)
  await b.box.exec('a1', 'id')
  const run = b.calls.find((c) => c[0] === 'run')!
  assert.ok(!run.some((x) => x.includes('/home/chrome')), 'no browser volume in the fallback')
  assert.equal(run[run.indexOf('--user') + 1], '1000:1000', 'the fallback never runs as root')
  assert.ok(b.calls.some((c) => c[0] === 'exec' && c.includes('root') && c.at(-1)!.includes('chown node:node /home/box')), 'home handed to the node user')
  assert.ok(!a.calls.some((c) => c.includes('--user')), 'isolated images keep their own users')
})
