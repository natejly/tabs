import { readdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { parseChatLink, parseCodeLink, parsePairLink } from '../main/remote'
import { computers, parsePeers, parseStatus } from '../main/tailscale'
import { agentBoxLabel, codeDigits, computerText, deviceKindLabel, grantLabel, hostOf, pairInput, pairedText, pairGate, pairLink, pairsAlone, phoneReach, portOf, removeMachineState, servingText } from '../renderer/src/plugins/devices/devices'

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
test('serve: the address is the https port that publishes this server under its own name, never another app\'s', () => {
  type H = Record<string, string>
  const at = (o: Record<string, H>, plain: number[] = [], name = 'home') => parseStatus(st, {
    TCP: Object.fromEntries(Object.keys(o).map((p) => [p, plain.includes(+p) ? { HTTP: true } : { HTTPS: true }])),
    Web: Object.fromEntries(Object.entries(o).map(([p, h]) => [`${name}.tail1.ts.net:${p}`, { Handlers: Object.fromEntries(Object.entries(h).map(([k, Proxy]) => [k, { Proxy }])) }])),
  }, '4000').serveUrl
  assert.equal(at({ 443: { '/': 'http://127.0.0.1:3000' }, 8443: { '/': 'http://127.0.0.1:4000' } }), 'https://home.tail1.ts.net:8443')
  assert.equal(at({ 8443: { '/': 'http://localhost:4000/' }, 443: { '/': 'http://127.0.0.1:4000' } }), 'https://home.tail1.ts.net')
  assert.equal(at({ 443: { '/': 'http://127.0.0.1:3000', '/tabs': 'http://127.0.0.1:4000' } }), undefined) // only a path of another site
  assert.equal(at({ 443: { '/': 'http://192.168.1.9:4000' } }), undefined) // another computer's port 4000
  assert.equal(at({ 443: { '/': 'https+insecure://localhost:4000' } }), 'https://home.tail1.ts.net')
  assert.equal(at({ 80: { '/': 'http://127.0.0.1:4000' }, 8443: { '/': 'http://127.0.0.1:4000' } }, [80]), 'https://home.tail1.ts.net:8443') // plain http is not https
  assert.equal(at({ 443: { '/': 'http://127.0.0.1:4000' } }, [], 'old-name'), undefined) // left from before a rename: the new name's 443 may be anything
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
  const list = await computers([{ id: 'b1', urls: ['https://serve.t.ts.net'] }], { cli: 'x', run: async () => JSON.stringify(st), answers: async (u) => { asked.push(u); return u === 'https://serve.t.ts.net' || u.includes('auto') || u.includes('100.64.0.6') }, auto: async (u) => (u === 'http://100.64.0.6:4000' ? {} : false) })
  assert.deepEqual(list, [
    { name: 'auto', os: 'linux', online: true, names: ['100.64.0.6', 'auto.t.ts.net'], url: 'http://100.64.0.6:4000', auto: true },
    { name: 'serve', os: 'linux', online: true, names: ['100.64.0.5', 'serve.t.ts.net'], url: 'https://serve.t.ts.net', paired: true, backendId: 'b1' },
    { name: 'none', os: 'linux', online: true, names: ['100.64.0.4', 'none.t.ts.net'] },
    { name: 'off', os: 'linux', online: false, names: ['100.64.0.3', 'off.t.ts.net'] },
  ])
  assert.ok(!asked.some((u) => u.includes('off') || u.includes('100.64.0.3')))
  assert.deepEqual(await computers([], { cli: 'x', run: async () => { throw new Error('down') } }), [])
})

test('tailnet computers: one in the list under another address is known by its machine id, a removed one by any of its names, and a tagged one needs a code', async () => {
  const st = net(peer({ DNSName: 'One.t.ts.net.', TailscaleIPs: ['100.64.0.3'] }), peer({ DNSName: 'tag.t.ts.net.', TailscaleIPs: ['100.64.0.4'], UserID: 99, Tags: ['tag:ci'] }))
  const look = async (known: Parameters<typeof computers>[0], removed: string[][] = []) => (await computers(known, { cli: 'x', run: async () => JSON.stringify(st), answers: async (u) => u.startsWith('http:'), auto: async () => ({ machineId: 'm3' }), removed })).map(({ name, paired, auto, moved, removed: gone }) => ({ name, paired, auto, ...(moved ? { moved } : {}), gone }))
  const tag = { name: 'tag', paired: undefined, auto: undefined, gone: undefined }
  assert.deepEqual(await look([{ id: 'b1', urls: ['https://one.example.com'], machineId: 'm3' }]), [{ name: 'One', paired: true, auto: true, moved: true, gone: undefined }, tag]) // not at an address the list has
  assert.deepEqual(await look([{ id: 'b1', urls: ['https://one.t.ts.net'], machineId: 'm3' }]), [{ name: 'One', paired: true, auto: true, gone: undefined }, tag])
  assert.deepEqual(await look([{ id: 'b1', urls: ['https://one.example.com'] }]), [{ name: 'One', paired: undefined, auto: true, gone: undefined }, tag])
  for (const names of [['m3'], ['100.64.0.3'], ['one.t.ts.net', 'other']]) assert.equal((await look([], [names]))[0]!.gone, true, names[0])
  assert.equal((await look([{ id: 'b1', urls: ['http://100.64.0.3:4000'] }], [['m3']]))[0]!.gone, undefined) // paired again by hand
  assert.ok(parsePeers({ ...net(peer({})), Self: { UserID: 7, Tags: ['tag:server'] } })[0]!.tagged) // this computer has a tag: the others refuse it
})

test('tailnet computers: one with the machine id of another that is in the list, or of this one, is not that one', async () => {
  const st = net(peer({ DNSName: 'one.t.ts.net.', TailscaleIPs: ['100.64.0.3'], Online: false }), peer({ DNSName: 'two.t.ts.net.', TailscaleIPs: ['100.64.0.4'] }))
  const two = async (known: Parameters<typeof computers>[0], self?: string) => { const { paired, moved, twin, backendId } = (await computers(known, { cli: 'x', run: async () => JSON.stringify(st), answers: async (u) => u.startsWith('http:'), auto: async () => ({ machineId: 'm1' }), ...(self ? { self } : {}) })).find((x) => x.name === 'two')!; return { paired, moved, twin, backendId } }
  const none = { paired: undefined, moved: undefined, twin: undefined, backendId: undefined }
  for (const url of ['http://100.64.0.3:4000', 'https://One.t.ts.net', 'http://one.t.ts.net:4000']) assert.deepEqual(await two([{ id: 'b1', urls: ['https://one.example', url], machineId: 'm1' }]), { ...none, twin: 'one' }, url) // also while that one is off
  for (const url of ['http://100.64.0.9:4000', 'https://one.example.com']) assert.deepEqual(await two([{ id: 'b1', urls: [url], machineId: 'm1' }]), { ...none, paired: true, moved: true, backendId: 'b1' }, url) // nobody else has that address: it moved, or it has a web address too
  const own = { id: 'b2', urls: ['http://100.64.0.4:4000'], machineId: 'm1' }
  assert.deepEqual(await two([{ id: 'b1', urls: ['http://100.64.0.3:4000'], machineId: 'm1' }, own]), { ...none, paired: true, backendId: 'b2' })
  assert.deepEqual(await two([{ id: 'b1', urls: ['http://100.64.0.3:4000'], machineId: 'm1' }, { ...own, urls: ['http://100.64.0.77:4000'] }]), { ...none, paired: true, moved: true, backendId: 'b2' }) // of two entries with that id, the one that is nobody else's
  assert.deepEqual(await two([], 'm1'), { ...none, twin: '' })
  assert.deepEqual(await two([], 'm2'), none)
})

test('the pair form takes whatever was copied: a join link, the terminal command, an address', () => {
  const link = 'boathouse://join?v=1&n=abc_-9'
  assert.deepEqual(pairInput(` ${link} `), { link })
  assert.deepEqual(pairInput(`Open this: ${link}`), { link })
  assert.deepEqual(pairInput('tabs-daemon join http://100.64.0.9:4000 12345678'), { url: 'http://100.64.0.9:4000', code: '12345678' })
  assert.deepEqual(pairInput('bin/tabs-daemon join http://100.64.0.9:4000 123456'), { url: 'http://100.64.0.9:4000', code: '123456' })
  assert.deepEqual(pairInput(' 100.64.0.9:4000 '), { url: '100.64.0.9:4000' })
  assert.deepEqual(pairInput(''), { url: '' })
  // A pair link's code is never used on a computer (main/index.ts handlePairLink): the owner types it.
  assert.deepEqual(pairInput('boathouse://pair?url=http%3A%2F%2F100.64.0.9%3A4000&code=123456'), { url: 'http://100.64.0.9:4000' })
  assert.deepEqual(['9221 3017', '9221-3017', '123456', '123456789'].map(codeDigits), ['92213017', '92213017', '123456', '12345678'])
})

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8')
test('a device id goes into the address as one piece, whatever is in it: a computer that pairs chooses its own', async () => {
  const asked: string[] = []
  Object.assign(globalThis, { window: { desktop: { environment: { platform: 'linux' }, getServerConnection: async () => ({ url: 'http://localhost:4999', token: 't' }) } } })
  mock.method(globalThis, 'fetch', async (u: string | URL, init?: RequestInit) => { asked.push(`${init?.method ?? 'GET'} ${new URL(String(u)).pathname}${new URL(String(u)).search}${new URL(String(u)).hash}`); return Response.json({}) })
  const { api } = await import('../renderer/src/api')
  for (const id of ['a?b', 'a/b', 'a#b', '../me']) {
    asked.length = 0
    await api.revokeDevice(id); await api.renameDevice(id, 'x'); await api.setDeviceCommands(id, null); await api.setDeviceSecrets(id, true); await api.removeMachine(id)
    const e = `/api/devices/${encodeURIComponent(id)}`
    assert.deepEqual(asked, [`DELETE ${e}`, `PUT ${e}/name`, `PUT ${e}/commands`, `PUT ${e}/secrets`, `DELETE ${e}/machine`])
  }
  mock.restoreAll()
  assert.deepEqual(read('../renderer/src/api.ts').match(/\/\$\{(?:id|\w+Id)\}/g), null, 'the other ids are encoded too')
})

test('every place that opens this server says that own computers then pair by themselves, and tells the server so', async () => {
  const up = { installed: true, connected: true, funnel: false }, gate = { checking: false, local: true, canCheck: true, dev: false }
  assert.ok(pairGate(up, gate).text.includes(pairsAlone()))
  assert.ok(!pairGate(up, { ...gate, noPairs: true }).text.includes(pairsAlone())) // the switch is off
  for (const s of ['off', 'taken', 'restart'] as const) for (const autoPair of [true, false]) assert.equal(/your other computers pair with this one by themselves/.test(servingText({ state: s, autoPair })), autoPair, s)
  const from: string[] = []
  for (const f of readdirSync(new URL('../renderer/src', import.meta.url), { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(f)) continue
    const src = read(`../renderer/src/${f}`), all = src.match(/api\.setBind\([^)]*\)/g)
    if (!all) continue
    from.push(f)
    for (const x of all) assert.match(x, /, true\)$/, f)
    assert.match(src, /pairsAlone\(\)|pairGate\(/, f)
  }
  assert.deepEqual(from.sort(), ['components/onboarding/PhoneAccess.tsx', 'plugins/devices/SettingsDevices.tsx'])
})

test('while a server is not open at the address of now the page says that Tabs goes on by itself, not to restart it', () => {
  assert.match(servingText({ state: 'restart', ip: '100.64.0.9', address: 'http://100.64.0.8:4000' }), /^This computer has a new Tailscale address\. Tabs moves its server there by itself/)
  assert.match(servingText({ state: 'restart', ip: '100.64.0.9' }), /^Turned on, but not open yet\. Tabs tries again every minute\./)
  assert.doesNotMatch(servingText({ state: 'restart', address: 'x' }) + servingText({ state: 'restart' }), /restart/i)
  assert.match(servingText({ state: 'on', address: 'http://100.64.0.9:4000', reachable: true }), /^On at http:\/\/100\.64\.0\.9:4000\. Computers/)
})

test('a row for one whose access was ended says that, and never that the two use each other', () => {
  const row = { name: 'n', os: 'linux', online: true, paired: true, backendId: 'b' }
  assert.equal(computerText({ ...row, said: 'x' }, true, 'Its access here was ended.'), 'Its access here was ended.')
  assert.equal(computerText({ ...row, said: 'x', inside: 'd' }, true, 'It still has a sign-in.'), 'It still has a sign-in.') // not "That computer removed this one"
  assert.equal(computerText({ ...row, said: 'x', online: false }, true, 'Its access here was ended.'), 'Offline')
  assert.match(computerText({ ...row, both: true }, true), /Each can run Bots/)
  assert.match(computerText(row, true), /^Paired one way/)
  assert.match(computerText({ ...row, paired: undefined, removed: true, inside: 'd' }, true), /^That computer removed this one, but/)
})

test('one paired while this computer\'s own server does not run: the row says that it cannot be checked, not "one way"', () => {
  const row = { name: 'n', os: 'linux', online: true, paired: true, backendId: 'b', alone: 'down' as const }
  assert.match(computerText(row, true), /^Paired: this computer can use it\. This computer's own server is not running/)
  assert.equal(computerText({ ...row, online: false }, true), 'Offline')
})

test('an address that a listed server only had besides its own says nothing once another computer has it; its own address does', async () => {
  const st = { BackendState: 'Running', Self: { UserID: 1 }, Peer: { a: { UserID: 1, OS: 'linux', Online: true, DNSName: 'new.t.ts.net.', TailscaleIPs: ['100.64.0.8'] } } }
  const at = async (urls: string[], machineId: string | undefined, says: string) => (await computers([{ id: 'x', urls, ...(machineId ? { machineId } : {}) }], { cli: 'x', run: async () => JSON.stringify(st), answers: async (u) => u.startsWith('http:'), auto: async () => ({ machineId: says }) }))[0]!.backendId
  const OLD = 'http://100.64.0.8:4000', NOW = 'http://100.64.0.9:4000'
  assert.equal(await at([NOW, OLD], 'm1', 'm2'), undefined)
  assert.equal(await at([NOW, OLD], 'm1', 'm1'), 'x')
  assert.equal(await at([NOW, OLD], undefined, 'm2'), 'x') // it never said which computer it is
  assert.equal(await at([OLD], 'm1', 'm2'), 'x')
})
