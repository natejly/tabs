import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listServers, parseListeners, stopServer } from './servers.js'

const lsof = 'p10\ncnode\nn127.0.0.1:3000\nn[::1]:3000\np11\ncControlCe\nn*:7000\np12\ncpython\nn192.168.1.5:8000\np13\ncnode\nn*:80\np14\ncvite\nn*:5173\np15\ncMyApp\nn127.0.0.1:9999\n'
const proc = (pid: number, ppid: number, pgid: number, command: string) => ({ pid, ppid, pgid, tpgid: 0, command })
const table = [proc(1, 0, 1, 'launchd'), proc(2, 1, 2, 'tabs-server'), proc(10, 2, 10, 'node dev'), proc(14, 5, 14, 'node vite'), proc(5, 1, 5, '-zsh'), proc(15, 2, 2, 'x')]

test('parse keeps loopback and wildcard listeners above 1023, one row per pid and port', () => {
  assert.deepEqual(parseListeners(lsof).map((r) => `${r.pid}:${r.port}`), ['10:3000', '11:7000', '14:5173', '15:9999'])
})
test('list drops system listeners and marks servers under this one as ours', () => {
  const s = listServers({ lsof: () => lsof, table, self: 2 })
  assert.deepEqual(s.map((x) => [x.port, x.ours]), [[3000, true], [5173, false], [9999, true]])
})
test('stop kills the group, but refuses one shared with the server', () => {
  const killed: number[] = []
  const kill = (p: number) => { killed.push(p) }
  const servers = listServers({ lsof: () => lsof, table, self: 2 })
  assert.deepEqual(stopServer(10, 3000, { servers, table, self: 2, kill }), { ok: true })
  assert.deepEqual(killed, [-10])
  assert.equal(stopServer(15, 9999, { servers, table, self: 2, kill }).ok, false)
  assert.equal(stopServer(10, 1234, { servers, table, self: 2, kill }).ok, false)
})
test('Linux background apps are not dev servers: no Stop button on the owner\'s remote desktop', () => {
  const out = 'p20\ncrustdesk\nn127.0.0.1:21118\np21\ncgnome-rem\nn*:3389\np22\ncnode\nn*:4321\n'
  assert.deepEqual(listServers({ lsof: () => out, table: [proc(22, 1, 22, 'node dev')], self: 2 }).map((s) => s.port), [4321])
})
