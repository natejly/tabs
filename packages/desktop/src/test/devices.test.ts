import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseChatLink, parseCodeLink, parsePairLink } from '../main/remote'
import { computers, parsePeers, parseStatus } from '../main/tailscale'
import { agentBoxLabel, codeDigits, deviceKindLabel, freshPhone, grantLabel, hostOf, pairInput, pairedText, pairGate, pairLink, phoneReach, portOf, removeMachineState } from '../renderer/src/plugins/devices/devices'

const st = { BackendState: 'Running', Self: { DNSName: 'home.tail1.ts.net.' } }
const serve = { TCP: { 443: { HTTPS: true } }, Web: { 'home.tail1.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4000' } } } } }

test('connected with serve', () => {
  assert.deepEqual(parseStatus(st, serve, '4000'), { installed: true, connected: true, funnel: false, selfDnsName: 'home.tail1.ts.net', serveUrl: 'https://home.tail1.ts.net' })
})
test('funnel on', () => {
  assert.equal(parseStatus(st, { ...serve, AllowFunnel: { 'home.tail1.ts.net:443': true } }, '4000').funnel, true)
})
test('not running', () => {
  const r = parseStatus({ BackendState: 'NeedsLogin' }, null, '4000')
  assert.equal(r.connected, false)
  assert.equal(r.serveUrl, undefined)
})
test('missing or other-port serve json', () => {
  assert.equal(parseStatus(st, null, '4000').serveUrl, undefined)
  assert.equal(parseStatus(st, serve, '5000').serveUrl, undefined)
})
test('device helpers', () => {
  assert.equal(pairLink('https://h.ts.net', '123456'), 'boathouse://pair?url=https%3A%2F%2Fh.ts.net&code=123456')
  assert.equal(deviceKindLabel('home'), 'Home')
  const d = (id: string, kind: 'home' | 'computer', label: string) => ({ id, kind, label }) as never
  assert.equal(agentBoxLabel({ agentBox: null }, [d('a', 'home', 'Mini'), d('b', 'computer', 'Air')]), 'Mini')
  assert.equal(agentBoxLabel({ agentBox: 'b' }, [d('a', 'home', 'Mini'), d('b', 'computer', 'Air')]), 'Air')
})

test('phone pairing copy does not assume Tailscale or a terminal', () => {
  const plain = { checking: false, local: true as boolean | null, canCheck: true, dev: false }
  const states = [
    null,
    { installed: false, connected: false, funnel: false },
    { installed: true, connected: false, funnel: false },
    { installed: true, connected: true, funnel: true },
    { installed: true, connected: true, funnel: false },
  ]
  for (const ts of states) {
    const g = pairGate(ts, plain)
    assert.doesNotMatch(g.text, /tailscale|tailnet|terminal/i, g.text)
  }
  const up = { installed: true, connected: true, funnel: false }
  assert.equal(pairGate(up, plain).action, 'open')
  assert.equal(pairGate(up, { ...plain, at: 'http://100.64.1.2:4000' }).action, 'code')
  // A code needs no https: the private-network listener is enough. An https address already published still wins.
  assert.equal(phoneReach(up as never, { hosts: ['127.0.0.1', '100.64.1.2'], tailnetIp: '100.64.1.2' }, '5123'), 'http://100.64.1.2:5123')
  assert.equal(phoneReach({ serveUrl: 'https://mac.example' }, { hosts: ['127.0.0.1', '100.64.1.2'], tailnetIp: '100.64.1.2' }, '5123'), 'https://mac.example')
  assert.equal(phoneReach(up as never, { hosts: ['127.0.0.1'], tailnetIp: '100.64.1.2', restartRequired: true }, '5123'), undefined) // saved, not listening yet
  assert.equal(phoneReach(null, null, '5123'), undefined)
  assert.equal(portOf('http://127.0.0.1:5123'), '5123')
  assert.equal(portOf('nonsense'), '')
})

test('parsePairLink', () => {
  assert.deepEqual(parsePairLink(pairLink('https://h.ts.net', '123456')), { url: 'https://h.ts.net', code: '123456' })
  assert.deepEqual(parsePairLink(pairLink('https://h.ts.net', '12345678')), { url: 'https://h.ts.net', code: '12345678' }) // owner codes
  for (const bad of ['boathouse://pair?url=https://h&code=1234567', 'boathouse://pair?url=https://h&code=123456789', 'boathouse://pair?url=https://h&code=1234567a', 'boathouse://inbox', 'grokbot-clone://pair?url=https://h&code=123456', 'boathouse://pair?url=https://h&code=12345', 'boathouse://pair?url=ftp://h&code=123456', 'boathouse://pair?url=https://h'])
    assert.equal(parsePairLink(bad), undefined, bad)
})

import { isPairableUrl } from '../main/remote'
import { pidAlive } from '../main/logic'
test('isPairableUrl: https, or http only to loopback/tailnet', () => {
  for (const ok of ['https://h.ts.net', 'http://100.64.0.1:4000', 'http://100.127.255.254', 'http://localhost:4000', 'http://127.0.0.1']) assert.equal(isPairableUrl(ok), true, ok)
  for (const bad of ['http://evil.com', 'http://100.63.0.1', 'http://100.128.0.1', 'http://192.168.1.5', 'http://100.64.0.1.evil.com', 'ftp://h', 'nope']) assert.equal(isPairableUrl(bad), false, bad)
  assert.equal(parsePairLink('boathouse://pair?url=http%3A%2F%2Fevil.com&code=123456'), undefined)
  assert.ok(parsePairLink('boathouse://pair?url=http%3A%2F%2F100.64.1.2%3A4000&code=123456'))
})
test('pidAlive', () => {
  assert.equal(pidAlive(process.pid), true)
  assert.equal(pidAlive(0), false)
  assert.equal(pidAlive(2 ** 22 + 12345), false)
})
import { isServerCommand } from '../main/logic'
test('isServerCommand', () => {
  assert.equal(isServerCommand('node --import tsx src/main.ts'), true)
  assert.equal(isServerCommand('/App/Boathouse Helper.app/Contents/MacOS/Boathouse Helper --type=utility --utility-sub-type=node.mojom.NodeService --service-sandbox-type=none'), true)
  assert.equal(isServerCommand('/App/Tabs Helper.app/Contents/MacOS/Tabs Helper --type=utility --utility-sub-type=node.mojom.NodeService --service-sandbox-type=none'), true)
  assert.equal(isServerCommand('/Applications/Slack.app/Contents/Frameworks/Slack Helper.app/Contents/MacOS/Slack Helper --type=utility --utility-sub-type=node.mojom.NodeService'), false)
  assert.equal(isServerCommand('/usr/sbin/cfprefsd agent'), false)
  assert.equal(isServerCommand(''), false)
})

test('parseChatLink: valid agent ids only', () => {
  assert.equal(parseChatLink('boathouse://chat/abc-123_X'), 'abc-123_X')
  for (const bad of ['boathouse://chat/', 'boathouse://chat/a/b', 'boathouse://chat/a b', 'boathouse://open', 'https://chat/abc', 'boathouse://chat/..%2fx']) assert.equal(parseChatLink(bad), undefined)
})

test('after pairing, the result says what this computer was granted; Settings shows each device\'s grant', () => {
  assert.equal(pairedText('home.ts.net:4000', 'owner', true), 'Paired. Full control of home.ts.net:4000, and it can use saved secrets. Switch to it any time under Servers.')
  assert.equal(pairedText('home.ts.net:4000', 'owner', false), 'Paired. Full control of home.ts.net:4000. Switch to it any time under Servers.')
  assert.equal(pairedText('h', 'device', false), 'Paired. Limited access to h. Switch to it any time under Servers.')
  assert.equal(pairedText('h', undefined, undefined), 'Paired. Limited access to h. Switch to it any time under Servers.') // an older server says nothing: never claim more
  assert.equal(hostOf('http://100.64.1.2:4000'), '100.64.1.2:4000')
  assert.deepEqual([grantLabel('owner'), grantLabel('device'), grantLabel(undefined)], ['Full control', 'Limited', undefined])
})

test('Remove shows for computers only and is enabled only while offline', () => {
  assert.equal(removeMachineState({ kind: 'home', online: false, label: 'Mac' }).show, false)
  assert.equal(removeMachineState({ kind: 'phone', online: false, label: 'iPhone' }).show, false)
  const on = removeMachineState({ kind: 'computer', online: true, label: 'box' })
  assert.deepEqual([on.show, on.disabled], [true, true])
  assert.match(on.title, /online/)
  const off = removeMachineState({ kind: 'computer', online: false, label: 'box' })
  assert.deepEqual([off.show, off.disabled], [true, false])
})

test('parseCodeLink: a session link becomes a code: navigate target; junk is undefined', () => {
  assert.equal(parseCodeLink('boathouse://code/bot-1/sess_2'), 'code:bot-1/sess_2')
  for (const bad of ['boathouse://code/a', 'boathouse://code/a/b/c', 'boathouse://code/a b/c', 'boathouse://chat/a/b']) assert.equal(parseCodeLink(bad), undefined)
})

const peer = (o: object) => ({ UserID: 7, OS: 'linux', Online: true, HostName: 'box', DNSName: 'box.tail1.ts.net.', TailscaleIPs: ['100.64.0.2', 'fd7a::2'], ...o })
const net = (...peers: object[]) => ({ BackendState: 'Running', Self: { UserID: 7 }, Peer: Object.fromEntries(peers.map((p, i) => [`k${i}`, p])) })

test('tailnet computers: own computers only', () => {
  assert.deepEqual(parsePeers(net(peer({}))), [{ name: 'box', os: 'linux', online: true, ip: '100.64.0.2', dns: 'box.tail1.ts.net' }])
  assert.deepEqual(parsePeers(net(peer({ OS: 'iOS' }), peer({ UserID: 8 }), peer({ ShareeNode: true }), peer({ TailscaleIPs: ['192.168.1.2'] }))), [])
  assert.equal(parsePeers(net(peer({ UserID: 99, Tags: ['tag:server'] }))).length, 1)
  assert.deepEqual(parsePeers({ ...net(peer({})), BackendState: 'Stopped' }), [])
})

test('tailnet computers: asks online ones, ready ones first, direct address when it pairs without a code', async () => {
  const st = net(peer({ DNSName: 'off.t.ts.net.', Online: false, TailscaleIPs: ['100.64.0.3'] }), peer({ DNSName: 'none.t.ts.net.', TailscaleIPs: ['100.64.0.4'] }), peer({ DNSName: 'serve.t.ts.net.', TailscaleIPs: ['100.64.0.5'] }), peer({ DNSName: 'auto.t.ts.net.', TailscaleIPs: ['100.64.0.6'] }))
  const asked: string[] = []
  const list = await computers([{ id: 'b1', urls: ['https://serve.t.ts.net'] }], { cli: 'x', run: async () => JSON.stringify(st), answers: async (u) => { asked.push(u); return u === 'https://serve.t.ts.net' || u.includes('auto') || u.includes('100.64.0.6') }, auto: async (u) => u === 'http://100.64.0.6:4000' })
  assert.deepEqual(list, [
    { name: 'auto', os: 'linux', online: true, url: 'http://100.64.0.6:4000', auto: true },
    { name: 'serve', os: 'linux', online: true, url: 'https://serve.t.ts.net', paired: true, backendId: 'b1' },
    { name: 'none', os: 'linux', online: true },
    { name: 'off', os: 'linux', online: false },
  ])
  assert.ok(!asked.some((u) => u.includes('off') || u.includes('100.64.0.3')))
  assert.deepEqual(await computers([], { cli: 'x', run: async () => { throw new Error('down') } }), [])
})

test('the pair form takes whatever was copied: a join link, the terminal command, an address', () => {
  const link = 'boathouse://join?v=1&n=abc_-9'
  assert.deepEqual(pairInput(` ${link} `), { link })
  assert.deepEqual(pairInput(`Open this: ${link}`), { link })
  assert.deepEqual(pairInput('boathouse-daemon join http://100.64.0.9:4000 12345678'), { url: 'http://100.64.0.9:4000', code: '12345678' })
  assert.deepEqual(pairInput('bin/boathouse-daemon join http://100.64.0.9:4000 123456'), { url: 'http://100.64.0.9:4000', code: '123456' })
  assert.deepEqual(pairInput(' 100.64.0.9:4000 '), { url: '100.64.0.9:4000' })
  assert.deepEqual(pairInput(''), { url: '' })
  // A pair link's code is never used on a computer (main/index.ts handlePairLink): the owner types it.
  assert.deepEqual(pairInput('boathouse://pair?url=http%3A%2F%2F100.64.0.9%3A4000&code=123456'), { url: 'http://100.64.0.9:4000' })
  assert.deepEqual(['9221 3017', '9221-3017', '123456', '123456789'].map(codeDigits), ['92213017', '92213017', '123456', '12345678'])
})

test('a phone counts as added only when it was not there before', () => {
  const d = (id: string, kind: 'phone' | 'computer') => ({ id, kind, label: id })
  const before = new Set(['old', 'mac'])
  assert.equal(freshPhone(before, [d('old', 'phone'), d('mac', 'computer')]), undefined)
  assert.equal(freshPhone(before, [d('old', 'phone'), d('box', 'computer')]), undefined) // a computer pairing meanwhile is not the phone
  assert.equal(freshPhone(before, [d('old', 'phone'), d('new', 'phone')])?.id, 'new')
})
