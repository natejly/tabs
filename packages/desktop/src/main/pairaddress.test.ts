import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPairableUrl } from '@tabs/protocol/joinlink'
import { shownError } from '../renderer/src/lib/visibility'
import { alreadyPaired, isOwnAddress, pairFailure, pairTarget, unreachable } from './pairaddress'
import { ipOf, parseIpOf } from './tailscale'

const names: Record<string, string> = { 'box.tail1.ts.net': '100.64.0.6' }
const lookup = async (n: string) => names[n]
const url = async (raw: string) => { const r = await pairTarget(raw, lookup); return 'url' in r ? r.url : r }

test('an address works as people type it: no scheme, a slash at the end, spaces around it', async () => {
  assert.equal(await url(' 100.99.2.50:4000 '), 'http://100.99.2.50:4000')
  assert.equal(await url('http://100.99.2.50:4000/'), 'http://100.99.2.50:4000')
  assert.equal(await url('localhost:4000'), 'http://localhost:4000')
  assert.equal(await url('https://home.example.com/'), 'https://home.example.com')
  assert.equal(await url('home.example.com'), 'https://home.example.com')
})

test('the .ts.net address Tabs shows for a phone works on a computer too, as the number Tailscale lists for it', async () => {
  for (const s of ['http://box.tail1.ts.net:4000', 'box.tail1.ts.net:4000', 'http://BOX.tail1.ts.net:4000/']) assert.equal(await url(s), 'http://100.64.0.6:4000', s)
  assert.equal(await url('box.tail1.ts.net'), 'https://box.tail1.ts.net') // no port: published over https
  assert.equal(await url('https://box.tail1.ts.net'), 'https://box.tail1.ts.net')
})

test('plain http goes nowhere it did not before: only loopback and Tailscale numbers', async () => {
  for (const s of ['http://evil.com', 'http://192.168.1.5:4000', 'http://box.tail1.ts.net.evil.com:4000', 'http://nobody.tail1.ts.net:4000']) assert.ok('error' in (await pairTarget(s, lookup)), s)
  assert.ok('error' in (await pairTarget('http://box.tail1.ts.net:4000', async () => '192.168.1.5'))) // the lookup itself is not trusted
  for (const s of ['http://box.tail1.ts.net:4000', '100.99.2.50:4000', 'box.tail1.ts.net']) assert.equal(isPairableUrl(await url(s) as string), true, s)
})

test('each refusal says what to do', async () => {
  const err = async (s: string) => ((await pairTarget(s, lookup)) as { error: string }).error
  assert.match(await err('http://evil.com'), /100\.x\.y\.z or a \.ts\.net name.*https/)
  assert.match(await err('http://nobody.tail1.ts.net:4000'), /does not list nobody\.tail1\.ts\.net.*Tailscale is on/)
  assert.match(await err('not an address'), /does not look right.*http:\/\/100\./)
  assert.match(await err(''), /does not look right/)
  assert.match(unreachable('http://100.64.0.6:4000'), /^Can't reach 100\.64\.0\.6:4000\. .*Let other computers use this server.*Tailscale/)
})

test('ipOf asks this computer\'s Tailscale, not DNS', async () => {
  const st = { BackendState: 'Running', Peer: { a: { DNSName: 'box.tail1.ts.net.', TailscaleIPs: ['fd7a::2', '100.64.0.6'] }, b: { DNSName: 'odd.tail1.ts.net.', TailscaleIPs: ['10.0.0.1'] } } }
  assert.equal(parseIpOf(st, 'box.tail1.ts.net'), '100.64.0.6')
  assert.equal(parseIpOf(st, 'odd.tail1.ts.net'), undefined)
  assert.equal(parseIpOf({ ...st, BackendState: 'Stopped' }, 'box.tail1.ts.net'), undefined)
  assert.equal(await ipOf('box.tail1.ts.net', async () => JSON.stringify(st), 'tailscale'), '100.64.0.6')
  assert.equal(await ipOf('box.tail1.ts.net', async () => { throw new Error('down') }, 'tailscale'), undefined)
})

test('only a network failure is called unreachable', async () => {
  const url = 'http://100.64.0.6:4000'
  assert.equal(pairFailure(await fetch('http://127.0.0.1:1').catch((e) => e), url), unreachable(url))
  assert.equal(pairFailure(new DOMException('timed out', 'TimeoutError'), url), unreachable(url))
  assert.equal(pairFailure(new Error('Could not save the pairing'), url), 'Could not save the pairing')
})

/** What the pairing form shows: a text over 160 characters becomes "Something went wrong." */
const shown = (text: string) => assert.equal(shownError(text, false), text)

test('a long Tailscale name does not turn the advice into "Something went wrong."', () => {
  for (const url of ['https://kitchen-macbook-pro.tail1234ab.ts.net', 'http://100.101.102.103:4000', `https://${'x'.repeat(63)}.tail1234ab.ts.net:8443`]) shown(unreachable(url))
  assert.match(unreachable('https://kitchen-macbook-pro.tail1234ab.ts.net'), /reach kitchen-macbook-pro\.tail1234ab\.ts\.net\./)
})

test('already paired: the way out follows the plain answer only; the server\'s own advice is passed on, and this computer\'s own address is named', () => {
  const plain = 'That computer is already paired.', odd = 'This server already knows that computer from a connection that was not paired. Remove it in Settings › Serving first, then pair again.'
  const gone = 'That computer was removed from this server. Pair it with a code.'
  assert.match(alreadyPaired(plain, false), /press Revoke next to it there \(Settings > Serving > Paired devices\), then use a new code/)
  assert.equal(alreadyPaired(undefined, false), alreadyPaired(plain, false))
  assert.equal(alreadyPaired(odd, false), odd)
  assert.equal(alreadyPaired(gone, false), gone)
  assert.match(alreadyPaired(plain, true), /this computer/)
  assert.match(alreadyPaired(plain, false, true), /stay paired as they were.*full control.*Add a computer/)
  assert.equal(alreadyPaired(odd, false, true), odd)
  for (const t of [plain, odd, gone]) for (const own of [true, false]) for (const held of [true, false]) shown(alreadyPaired(t, own, held))
})

test('isOwnAddress: this computer\'s port at one of its own addresses, or its published name', () => {
  const own = { localUrl: 'http://localhost:4000', ips: ['127.0.0.1', '100.64.0.9'], serveUrl: 'https://desk.tail1.ts.net' }
  for (const u of ['http://100.64.0.9:4000', 'http://localhost:4000', 'https://desk.tail1.ts.net']) assert.equal(isOwnAddress(u, own), true, u)
  for (const u of ['http://100.64.0.9:4100', 'http://100.64.0.6:4000', 'https://box.tail1.ts.net', 'nonsense']) assert.equal(isOwnAddress(u, own), false, u)
})
