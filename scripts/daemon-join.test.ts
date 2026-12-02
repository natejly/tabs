import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { machineId } from '../packages/daemon/src/machine-id.js'
import { loadServers, serversFile } from '../packages/daemon/src/servers.js'
import { encodeJoin } from '../packages/desktop/src/main/join.js'
import { enroll, parseArgs, type Opts } from './daemon-join.js'

const ENV = { BOATHOUSE_DATA_ROOT: '/data/x' }

test('parseArgs: url + code, label, and a join link; junk is refused', () => {
  const o = parseArgs(['--', 'http://100.64.1.2:4000/', '123456', '--label', ' sliger '], ENV) as Opts
  assert.deepEqual(o.targets, [{ url: 'http://100.64.1.2:4000', code: '123456' }])
  assert.equal(o.label, 'sliger')
  assert.equal(o.dataRoot, '/data/x')
  const link = encodeJoin([{ name: 'Mac', url: 'http://100.64.1.2:4000', code: '12345678' }, { name: 'Box', url: 'https://box.ts.net', code: '654321' }])
  assert.deepEqual((parseArgs([link], ENV) as Opts).targets, [{ url: 'http://100.64.1.2:4000', code: '12345678', name: 'Mac' }, { url: 'https://box.ts.net', code: '654321', name: 'Box' }])
  for (const bad of [[], ['http://100.64.1.2:4000'], ['http://example.com', '123456'], ['http://100.64.1.2:4000', 'abc'], ['--nope'], ['boathouse://join?v=1&n=x'], ['http://100.64.1.2:4000', '123456', '--label']]) assert.ok('error' in (parseArgs(bad, ENV) as object), bad.join(' '))
})

test('enroll: redeems as this computer and writes daemon-servers.json (0600); a failed node does not stop the rest', async () => {
  const seen: any[] = []
  const srv = createServer((req, res) => {
    let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => {
      const b = JSON.parse(s); seen.push({ url: req.url, ...b })
      if (b.code === '000000') return void res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"That code is wrong"}')
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ deviceId: b.machineId, deviceToken: `tok-${b.code}`, grant: 'owner', expiresAt: 1, secrets: false }))
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gb-dj-')))
  try {
    const res = await enroll({ dataRoot: root, label: 'sliger', targets: [{ url, code: '000000' }, { url, code: '12345678', name: 'Mac' }, { url: 'http://127.0.0.1:1', code: '123456' }] })
    assert.deepEqual(res.map((r) => r.ok), [false, true, false])
    assert.match(res[0]!.error!, /wrong/)
    assert.equal(seen[1].url, '/pair/complete')
    assert.equal(seen[1].machineId, machineId(root)) // the same id the daemon says hello with
    assert.equal(seen[1].label, 'sliger')
    assert.equal(seen[1].platform, process.platform)
    assert.deepEqual(loadServers(root), [{ url, deviceToken: 'tok-12345678', label: 'Mac' }])
    assert.equal(statSync(serversFile(root)).mode & 0o777, 0o600)
    assert.ok(!readFileSync(join(root, 'machine-id'), 'utf8').includes('tok-'))
  } finally { srv.close() }
})
