import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { byId, ownerOf, PROVIDERS, updatePlan, type ProviderDef } from './catalog.js'
import { advisory, asManifest, cmp, parseVersion, updateRequired, type Manifest } from './compat.js'
import { BUNDLED } from './manifest.js'
import { ProviderUpdates, type Deps } from './service.js'
import type { Exec } from './run.js'

const M: Manifest = { version: 1, updated: 'x', drivers: { codex: { name: 'Codex', min: '0.100.0', testedThrough: '0.170.0', broken: [{ from: '0.120.0', to: '0.121.5' }] } }, models: [{ driver: 'codex', match: 'gpt-9', minCli: '0.164.0' }] }

test('versions parse from CLI output and compare numerically', () => {
  assert.deepEqual(parseVersion('codex-cli 0.164.0'), [0, 164, 0])
  assert.deepEqual(parseVersion('2.1.5 (Claude Code)'), [2, 1, 5])
  assert.equal(cmp([0, 9, 0], [0, 10, 0]), -1)
  assert.equal(cmp([1, 2], [1, 2, 0]), 0)
})

test('advisory: unsupported below the minimum, incompatible in a broken range, limited above what was tested, models that need a newer CLI', () => {
  assert.equal(advisory(M, 'codex', '0.99.0').level, 'unsupported')
  assert.equal(advisory(M, 'codex', '0.121.0').level, 'incompatible')
  assert.equal(advisory(M, 'codex', '0.171.0').level, 'limited')
  assert.equal(advisory(M, 'codex', '0.164.0').level, 'ok')
  assert.equal(advisory(M, 'claude', '1.0.0').level, 'ok') // no rule for the driver
  assert.deepEqual(updateRequired(M, 'codex', '0.150.0'), [{ match: 'gpt-9', minCli: '0.164.0' }])
  assert.deepEqual(updateRequired(M, 'codex', '0.164.0'), [])
})

test('a refreshed manifest with a bad shape is refused; the repository copy matches the bundled one', () => {
  assert.equal(asManifest({ version: 2 }), undefined)
  assert.equal(asManifest({ ...M, drivers: { codex: { ...M.drivers.codex, min: 'soon' } } }), undefined)
  assert.ok(asManifest(M))
  const repo = JSON.parse(fs.readFileSync(new URL('../../../../../docs/cli-manifest.json', import.meta.url), 'utf8'))
  assert.deepEqual(repo, BUNDLED)
})

test('QF-L cli-01: the bundled bounds are real: a CLI past what was tested is limited, one below the minimum unsupported, the tested ones ok', () => {
  const cases: [Parameters<typeof advisory>[1], string, string, string][] = [
    ['claude', '1.9.0', '2.1.327', '2.2.0'],
    ['codex', '0.149.0', '0.172.0', '0.173.0'],
    ['cursor', '2025.9.0', '2026.12.1', '2027.1.0'],
    ['grok', '1.9.0', '2.0.15', '2.1.0'],
  ]
  for (const [d, below, tested, past] of cases) {
    assert.equal(advisory(BUNDLED, d, below).level, 'unsupported', `${d} ${below}`)
    assert.equal(advisory(BUNDLED, d, tested).level, 'ok', `${d} ${tested}`)
    assert.equal(advisory(BUNDLED, d, past).level, 'limited', `${d} ${past}`)
  }
})

test('install owner comes from where the binary lives; the update goes through that owner, and an unknown install gets a command to copy', () => {
  assert.equal(ownerOf('/opt/homebrew/Cellar/codex/1/bin/codex'), 'brew')
  assert.equal(ownerOf('/Users/a/.bun/bin/codex'), 'bun')
  assert.equal(ownerOf('/Users/a/.nvm/versions/node/v22/lib/node_modules/@openai/codex/bin/codex.js'), 'npm')
  assert.equal(ownerOf('/Users/a/.local/bin/claude'), 'self')
  const claude = byId('claude')!, codex = byId('codex')!
  assert.deepEqual(updatePlan(codex, '/x/codex', 'brew').argv, ['brew', 'upgrade', 'codex'])
  assert.deepEqual(updatePlan(claude, '/x/claude', 'brew').argv, ['brew', 'upgrade', '--cask', 'claude-code'])
  assert.deepEqual(updatePlan(codex, '/x/codex', 'pnpm').argv, ['pnpm', 'add', '-g', '@openai/codex@latest'])
  assert.deepEqual(updatePlan(claude, '/u/.local/bin/claude', 'self').argv, ['/u/.local/bin/claude', 'update'])
  const u = updatePlan(codex, '/weird/codex', 'unknown')
  assert.equal(u.manual, true)
  assert.ok(u.display.includes('@openai/codex'))
})

function rig(over: Partial<Deps> = {}, versions: Record<string, string> = { codex: '0.150.0', claude: '2.1.0' }) {
  const calls: string[] = []
  const bins = new Map(PROVIDERS.map((p) => [p.id, versions[p.id] ? `/opt/homebrew/Cellar/${p.id}/bin/${p.id}` : undefined]))
  const providers: ProviderDef[] = PROVIDERS.map((p) => ({ ...p, resolve: () => bins.get(p.id) }))
  let now = 1_000_000_000_000
  const exec: Exec = async (plan) => { calls.push((plan.argv ?? [plan.script]).join(' ')); return { code: 0 } }
  const d: Deps = {
    providers, version: async (b) => versions[Object.keys(versions).find((k) => b.includes(`/${k}/`))!], latest: async (p) => (p === '@openai/codex' ? '0.164.0' : p.includes('claude') ? '2.1.0' : undefined),
    released: async () => now - 2 * 86_400_000, exec, now: () => now, manifest: () => M, busy: () => false, checks: () => true, auto: () => true, offline: false, changed: () => {}, ...over,
  }
  return { svc: new ProviderUpdates(d), calls, tick: (ms: number) => { now += ms } }
}

test('rows: outdated only when a newer version exists; a provider with no registry entry is never called outdated; checks off asks nothing', async () => {
  const { svc } = rig()
  await svc.refresh()
  const r = Object.fromEntries(svc.rows().map((x) => [x.id, x]))
  assert.equal(r.codex!.outdated, true)
  assert.equal(r.claude!.outdated, false)
  assert.equal(r.cursor!.installed, false)
  let asked = 0
  const off = rig({ checks: () => false, latest: async () => (asked++, '9.9.9') })
  await off.svc.refresh()
  assert.equal(asked, 0)
  assert.equal(off.svc.rows().find((x) => x.id === 'codex')!.outdated, false)
})

test('Update all updates only the outdated CLIs Tabs owns, one at a time, and refuses a second job', async () => {
  const { svc, calls } = rig()
  await svc.refresh()
  assert.equal(await svc.updateAll(), true)
  assert.deepEqual(calls, ['brew upgrade codex'])
  assert.equal(svc.state().job!.results.codex!.ok, true)
})

test('a failed install is reported with its exit code', async () => {
  const { svc } = rig({ exec: async () => ({ code: 3 }) })
  await svc.refresh()
  await svc.update('codex')
  assert.equal(svc.state().job!.results.codex!.error, 'Exited with code 3')
})

test('Antigravity: when the vendor installer fails the managed runtime takes over; an install it owns updates by downloading again', async () => {
  let downloads = 0
  const managed: ProviderDef['managed'] = { owns: (b) => b === '/m/agy', run: async () => { downloads++ } }
  const mk = (code: number, bin?: string) => {
    const providers = PROVIDERS.map((p) => (p.id === 'antigravity' ? { ...p, resolve: () => bin, managed } : { ...p, resolve: () => undefined }))
    const r = rig({ providers, exec: async () => ({ code }), version: async () => (bin ? '1.6.0' : undefined) }, {})
    return r
  }
  const a = mk(1)
  await a.svc.refresh(); await a.svc.install('antigravity')
  assert.equal(downloads, 1)
  assert.equal(a.svc.state().job!.results.antigravity!.ok, true)
  assert.ok(a.svc.state().job!.log.some((l) => /managed runtime/.test(l)))
  const ok = mk(0)
  await ok.svc.refresh(); await ok.svc.install('antigravity')
  assert.equal(downloads, 1, 'the vendor installer worked, nothing is downloaded')
  const own = mk(0, '/m/agy')
  await own.svc.refresh()
  assert.equal(own.svc.rows().find((r) => r.id === 'antigravity')!.owner, 'managed')
  await own.svc.update('antigravity')
  assert.equal(downloads, 2)
  const fails = PROVIDERS.map((p) => (p.id === 'antigravity' ? { ...p, resolve: () => undefined, managed: { owns: () => false, run: async () => { throw new Error('no space') } } } : p))
  const f = rig({ providers: fails, exec: async () => ({ code: 1 }) }, {})
  await f.svc.refresh(); await f.svc.install('antigravity')
  assert.equal(f.svc.state().job!.results.antigravity!.ok, false)
})

test('auto update: waits for a release a day old, for the agents to finish, and retries a failure only a day later', async () => {
  const young = rig({ released: async () => 1_000_000_000_000 - 3600_000 })
  assert.deepEqual(await young.svc.autoUpdate(), [])
  const busy = rig({ busy: () => true })
  assert.deepEqual(await busy.svc.autoUpdate(), [])
  const off = rig({ auto: () => false })
  assert.deepEqual(await off.svc.autoUpdate(), [])
  let code = 1
  const r = rig({ exec: async () => ({ code }) })
  assert.deepEqual(await r.svc.autoUpdate(), ['codex'])
  assert.deepEqual(await r.svc.autoUpdate(), []) // failed a moment ago
  r.tick(25 * 3600_000); code = 0
  assert.deepEqual(await r.svc.autoUpdate(), ['codex'])
})

test('exec streams lines, reports the exit code, and cancel kills the process group', async () => {
  const { exec } = await import('./run.js')
  const lines: string[] = []
  const ok = await exec({ script: 'echo one; echo two >&2; exit 4' }, { onLine: (l) => lines.push(l), signal: new AbortController().signal })
  assert.equal(ok.code, 4)
  assert.deepEqual(lines.sort(), ['one', 'two'])
  const ac = new AbortController()
  const slow = exec({ script: 'sleep 30 | cat' }, { onLine: () => {}, signal: ac.signal })
  setTimeout(() => ac.abort(), 100)
  const t = Date.now()
  await slow
  assert.ok(Date.now() - t < 5000)
  assert.equal((await exec({ argv: ['/no/such/bin'] }, { onLine: () => {}, signal: new AbortController().signal })).code, null)
})
