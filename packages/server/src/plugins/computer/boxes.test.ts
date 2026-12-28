import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FOLDER_FILE } from '@tabs/protocol/dataroot'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { boxPrefs } from './boxes.js'
import { boxVolumeId, createDockerBox, parseStats, type DockerFn } from './docker.js'

/** Fake docker: `vols` exist; the container exists (running unless `stopped`) once `run -d` ran or `have`. */
function fake(o: { vols?: string[]; have?: boolean; stopped?: boolean; out?: Record<string, string> } = {}) {
  const calls: string[][] = []
  let exists = o.have ?? false
  const vols = new Set(o.vols ?? [])
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return exists ? { ...ok, stdout: o.stopped ? 'false' : 'true' } : { ...ok, stderr: 'No such object', code: 1 }
    if (args[0] === 'volume' && args[1] === 'inspect') return vols.has(args[2]!) ? ok : { ...ok, code: 1 }
    if (args[0] === 'volume' && args[1] === 'ls') return { ...ok, stdout: [...vols].join('\n') }
    if (args[0] === 'volume' && args[1] === 'rm') return (vols.delete(args[2]!), ok)
    if (args[0] === 'volume' && args[1] === 'create') return (vols.add(args[2]!), ok)
    if (args[0] === 'run' && args.includes('-d')) exists = true
    if (args[0] === 'rm') exists = false
    const key = args[0] === 'exec' ? args.slice(1).join(' ') : args.join(' ')
    for (const [k, v] of Object.entries(o.out ?? {})) if (key.includes(k)) return { ...ok, stdout: v }
    return ok
  }
  return { calls, docker, vols }
}
const copies = (calls: string[][]) => calls.filter((c) => c[0] === 'run' && c.includes('--rm'))

test('memory limit comes from limits(); default 2g; unknown sizes fall back', async () => {
  for (const [lim, want] of [[undefined, '2g'], [4, '4g'], [3, '2g']] as const) {
    const f = fake()
    await createDockerBox('img', { lazyStart: true, docker: f.docker, limits: () => ({ memoryGb: lim }) }).exec('a1', ':')
    const run = f.calls.find((c) => c[0] === 'run')!
    assert.equal(run[run.indexOf('--memory') + 1], want)
  }
})

test('snapshot: stops the box and copies home + chrome volumes to -snap volumes as root', async () => {
  const f = fake({ have: true, vols: ['boathouse-box-a1', 'boathouse-box-a1-chrome'] })
  await createDockerBox('img', { lazyStart: true, docker: f.docker }).snapshot!('a1')
  assert.ok(f.calls.some((c) => c[0] === 'stop' && c[1] === 'boathouse-box-a1'))
  const cp = copies(f.calls)
  assert.equal(cp.length, 2)
  assert.ok(cp[0]!.join(' ').includes('-u root -v boathouse-box-a1:/from -v boathouse-box-a1-snap:/to img sh -c find /to -mindepth 1 -delete; cp -a /from/. /to/'))
  assert.ok(cp[1]!.join(' ').includes('boathouse-box-a1-chrome:/from -v boathouse-box-a1-chrome-snap:/to'))
  await assert.rejects(createDockerBox('img', { lazyStart: true, docker: fake().docker }).snapshot!('zz'), /nothing to snapshot/)
})

test('update: snapshot then rm -f the container only; volumes kept', async () => {
  const f = fake({ have: true, vols: ['boathouse-box-a1', 'boathouse-box-a1-chrome'] })
  await createDockerBox('img', { lazyStart: true, docker: f.docker }).update!('a1')
  const rm = f.calls.findIndex((c) => c[0] === 'rm' && c.includes('-f'))
  assert.ok(rm > f.calls.findIndex((c) => c[0] === 'run' && c.includes('--rm')))
  assert.ok(!f.calls.some((c) => c[0] === 'volume' && c[1] === 'rm'))
})

test('restore: copies snapshots back; no snapshot is a clear error and nothing is removed', async () => {
  const f = fake({ have: true, vols: ['boathouse-box-a1', 'boathouse-box-a1-chrome', 'boathouse-box-a1-snap', 'boathouse-box-a1-chrome-snap'] })
  await createDockerBox('img', { lazyStart: true, docker: f.docker }).restore!('a1')
  assert.ok(copies(f.calls)[0]!.join(' ').includes('boathouse-box-a1-snap:/from -v boathouse-box-a1:/to'))
  const g = fake({ have: true, vols: ['boathouse-box-a1'] })
  await assert.rejects(createDockerBox('img', { lazyStart: true, docker: g.docker }).restore!('a1'), /^Error: No snapshot/)
  assert.ok(!g.calls.some((c) => c[0] === 'rm'))
})

test('orphans: removes only box volumes (and snaps) of unknown Bots', async () => {
  const f = fake({ vols: ['boathouse-box-live', 'boathouse-box-live-chrome', 'boathouse-box-gone', 'boathouse-box-gone-chrome-snap', 'grokbot-box-old-chrome', 'postgres_data', 'boathouse-other'] })
  const removed = await createDockerBox('img', { lazyStart: true, docker: f.docker }).removeOrphans!(new Set(['live']))
  assert.deepEqual(removed.sort(), ['boathouse-box-gone', 'boathouse-box-gone-chrome-snap', 'grokbot-box-old-chrome'])
  assert.ok(f.vols.has('postgres_data') && f.vols.has('boathouse-box-live'))
  assert.ok(!f.calls.some((c) => c[0] === 'system'))
  assert.equal(boxVolumeId('postgres_data'), undefined)
})

test('orphans: nothing is removed while this computer has other data, whose Bots may be missing here, and the owner is told why', async () => {
  const f = fake({ vols: ['boathouse-box-newer', 'boathouse-box-newer-chrome'] })
  const m = makeCtx(new FakeClaude([]), createDockerBox('img', { lazyStart: true, docker: f.docker })), was = process.env.HOME, home = fs.mkdtempSync(path.join(os.tmpdir(), 'box-orphans-'))
  try {
    process.env.HOME = home
    boxPrefs(m.ctx).put({ id: 'newer', memoryGb: 4 })
    const app = createApp(m.ctx, 'tok')
    const clean = async () => { const r = await app.request('/api/computer/cleanup-orphans', { method: 'POST', headers: { authorization: 'Bearer tok' } }); return { status: r.status, json: await r.json() as { removed?: string[]; error?: string } } }
    const own = path.join(home, '.boathouse'), backup = path.join(home, 'Restored')
    for (const choice of [{ next: { root: backup, seq: 0 } }, { root: backup, before: [own] }, { before: [backup] }]) { // asked for, on the backup, and back again
      fs.writeFileSync(path.join(home, FOLDER_FILE), JSON.stringify(choice))
      const r = await clean()
      assert.equal(r.status, 409)
      assert.match(r.json.error!, /^Nothing was removed\. .*another data folder/)
      assert.equal(f.vols.size, 2)
      assert.ok(boxPrefs(m.ctx).get('newer'))
    }
    fs.rmSync(path.join(home, FOLDER_FILE))
    assert.deepEqual(await clean(), { status: 200, json: { removed: ['boathouse-box-newer', 'boathouse-box-newer-chrome'] } })
  } finally {
    if (was === undefined) delete process.env.HOME; else process.env.HOME = was
    m.cleanup(); fs.rmSync(home, { recursive: true, force: true })
  }
})

test('stats: parses docker stats and du; undefined when not running', async () => {
  const json = JSON.stringify({ CPUPerc: '12.50%', MemUsage: '300MiB / 2GiB' })
  const f = fake({ have: true, out: { 'stats --no-stream': json, 'du -sk /home/box': '2048\t/home/box' } })
  assert.deepEqual(await createDockerBox('img', { lazyStart: true, docker: f.docker }).stats!('a1'), { cpuPct: 12.5, memBytes: 314572800, memLimitBytes: 2147483648, diskBytes: 2048 * 1024 })
  assert.equal(await createDockerBox('img', { lazyStart: true, docker: fake().docker }).stats!('a1'), undefined)
  assert.deepEqual(parseStats('nope'), {})
})

test('cleanup: running only; reports freed bytes', async () => {
  let n = 0
  const f = fake({ have: true })
  const inner = f.docker
  const docker: DockerFn = async (a) => (a.join(' ').includes('awk') ? { stdout: n++ ? '100\n' : '600\n', stderr: '', combined: '', code: 0 } : inner(a))
  assert.deepEqual(await createDockerBox('img', { lazyStart: true, docker }).cleanup!('a1'), { freedBytes: 500 * 1024 })
  await assert.rejects(createDockerBox('img', { lazyStart: true, docker: fake({ have: true, stopped: true }).docker }).cleanup!('a1'), /Start this computer/)
})

test('dock: hide kills tint2 as root; show starts it as chrome; stopped box is left alone', async () => {
  const f = fake({ have: true })
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  await box.dock!('a1', false)
  assert.deepEqual(f.calls.at(-1), ['exec', '-u', 'root', 'boathouse-box-a1', 'pkill', '-u', 'chrome', '-x', 'tint2'])
  await box.dock!('a1', true)
  assert.deepEqual(f.calls.at(-1)!.slice(0, 4), ['exec', '-u', 'chrome', 'boathouse-box-a1'])
  assert.match(f.calls.at(-1)!.at(-1)!, /tint2 -c \/etc\/xdg\/tint2\/tint2rc/)
  const s = fake({ have: true, stopped: true })
  await createDockerBox('img', { lazyStart: true, docker: s.docker }).dock!('a1', false)
  assert.ok(!s.calls.some((c) => c[0] === 'exec'))
})
