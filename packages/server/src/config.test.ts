import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { envPaths, loadConfig, type Config } from './config.js'

test('envPaths ends with the data root .env, the lowest-precedence entry', () => {
  const prevB = process.env.BOATHOUSE_DATA_ROOT
  const prevG = process.env.GROKBOT_DATA_ROOT
  const restore = () => {
    if (prevB === undefined) delete process.env.BOATHOUSE_DATA_ROOT; else process.env.BOATHOUSE_DATA_ROOT = prevB
    if (prevG === undefined) delete process.env.GROKBOT_DATA_ROOT; else process.env.GROKBOT_DATA_ROOT = prevG
  }
  try {
    delete process.env.BOATHOUSE_DATA_ROOT
    process.env.GROKBOT_DATA_ROOT = '/tmp/old-data-root'
    assert.equal(envPaths().at(-1), path.join('/tmp/old-data-root', '.env'))
    process.env.BOATHOUSE_DATA_ROOT = '/tmp/some-data-root'
    assert.equal(envPaths().at(-1), path.join('/tmp/some-data-root', '.env'))
  } finally { restore() }
})

/** Name, field, values that work and what they become, values that must stop the start, and what the error says to use. */
const SETTINGS: [env: string, field: keyof Config, good: [string, unknown][], bad: string[], says: RegExp][] = [
  ['BOATHOUSE_EXEC', 'exec', [['strict', 'strict']], ['strikt', 'Strict', 'strict ', '1', '0', 'off'], /Set it to strict, or leave it out\./],
  ['BOATHOUSE_REQUIRE_DATA', 'requireData', [['1', true], ['0', false]], ['true', 'yes', '2', ' '], /Set it to 1 for on or 0 for off, or leave it out\./],
  ['BOATHOUSE_DB_CORRUPT', 'dbCorrupt', [['stop', 'stop']], ['restore', 'STOP', '1'], /Set it to stop, or leave it out\./],
  ['BOATHOUSE_DRAIN_MS', 'drainMs', [['600000', 600_000], ['0', 0], ['2147483647', 2147483647]], ['10m', '-1', '1.5', '1e3', 'Infinity', '2147483648'], /Set it to a whole number of milliseconds up to 2147483647, such as 600000 for 10 minutes/],
  ['BOATHOUSE_HOLD_FILE', 'holdFile', [['/run/tabs/hold', '/run/tabs/hold']], ['hold', './hold', '~/hold', '1'], /Set it to the full path of a file/],
  ['BOATHOUSE_TLS', 'tls', [['1', true], ['0', false]], ['on', 'false'], /Set it to 1 for on or 0 for off/],
  ['BOATHOUSE_TAILNET_IFACE', 'tailnetIface', [['tailscale0', 'tailscale0'], ['utun4', 'utun4']], ['100.64.0.1', 'fd7a::1', 'tailscale 0', 'dev/tun0', 'sixteen-letters-'], /Set it to the name of a network interface/],
  ['BOATHOUSE_STANDBY', 'standby', [['1', true], ['0', false]], ['standby', '01'], /Set it to 1 for on or 0 for off/],
]
const tmp = (t: TestContext): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'))
  t.after(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}

test('the settings for a server that runs unattended are all off when unset or empty, and the rest of the config is as before', (t) => {
  const root = tmp(t)
  for (const env of [{}, Object.fromEntries(SETTINGS.map(([name]) => [name, '']))]) {
    const cfg = loadConfig({ PORT: '4123', ...env }, root)
    for (const [name, field] of SETTINGS) { assert.ok(field in cfg, `${name} is read into cfg.${field}`); assert.equal(cfg[field], undefined, name) }
    assert.deepEqual([cfg.dataRoot, cfg.port, cfg.boxImage, cfg.maxBoxes], [root, 4123, 'node:20-bookworm', undefined])
  }
})

test('each of them turns on by itself', (t) => {
  const root = tmp(t)
  for (const [name, field, good] of SETTINGS) {
    for (const [value, want] of good) {
      const cfg = loadConfig({ [name]: value }, root)
      assert.deepEqual(SETTINGS.map(([, f]) => cfg[f]), SETTINGS.map(([, f]) => (f === field ? want : undefined)), `${name}=${value}`)
    }
  }
})

test('a wrong value stops the start with a plain message that names the setting, and no data folder is made', (t) => {
  const root = path.join(tmp(t), 'data')
  for (const [name, , , bad, says] of SETTINGS) {
    for (const value of bad) {
      assert.throws(() => loadConfig({ [name]: value }, root), (e: Error) => {
        assert.ok(e.message.startsWith(`${name} cannot be ${JSON.stringify(value)}, so this server did not start. `), e.message)
        assert.match(e.message, says)
        return true
      }, `${name}=${value}`)
      assert.equal(fs.existsSync(root), false, `${name}=${value}`)
    }
  }
})
