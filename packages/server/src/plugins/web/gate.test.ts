import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registrableDomain } from '@boathouse/protocol'
import { BUILTIN_SITES, cleanUrl, fetchNeedsAsk, searchChats } from './gate.js'
import { webSearchTool } from './tools.js'

const ask = (url: string, o: { sites?: string[]; seen?: string } = {}) => fetchNeedsAsk(url, o)

test('BUILTIN_SITES entries are registrable domains or host + path prefix', () => {
  for (const d of BUILTIN_SITES) { const h = d.split('/')[0]!; assert.ok(registrableDomain(h) === h || d.includes('/') || h.endsWith('.google.com'), d) }
})

test('cleanUrl strips tracking params and fragment, keeps ref, no trailing ?', () => {
  assert.equal(cleanUrl('https://a.com/p?utm_source=x&id=3&FBCLID=z&gclid=q#top'), 'https://a.com/p?id=3')
  assert.equal(cleanUrl('https://a.com/p?utm_medium=x&mc_eid=1#f'), 'https://a.com/p')
  assert.equal(cleanUrl('https://github.com/o/r?ref=main'), 'https://github.com/o/r?ref=main')
  assert.equal(cleanUrl('not a url'), 'not a url')
})

test('fetchNeedsAsk: known host and short query runs; long values, blobs, hex and seen text ask', () => {
  assert.equal(ask('https://www.google.com/search?q=rust+async+traits'), false)
  assert.equal(ask(`https://www.google.com/search?q=${'a'.repeat(80)}`), true)
  assert.equal(ask(`https://www.google.com/search?q=${encodeURIComponent(btoa('my password is hunter2 and ssn 123'))}`), true)
  assert.equal(ask('https://www.google.com/search?q=9f86d081884c7d659a2feaa0c55ad015'), true)
  assert.equal(ask('https://www.google.com/url?q=https://evil.example/?d=x'), true)
  assert.equal(ask('https://www.google.com/search?q=tangerine+falcon'), false)
  assert.equal(ask('https://www.google.com/search?q=tangerine+falcon', { seen: 'Your verification code: tangerine-falcon' }), true)
  assert.equal(ask('https://www.google.com/search?tangerine-falcon=1', { seen: 'Your verification code: tangerine-falcon' }), true) // keys too
  assert.equal(ask('https://u:p@www.google.com/search?q=a'), true)
  assert.equal(ask('ftp://example.com/x'), true)
})

test('fetchNeedsAsk: a link that is verbatim in the content is not a leak', () => {
  const link = 'https://jobs.lever.co/acme/123?lever-source=LinkedIn'
  assert.equal(ask(link, { seen: `Apply here: ${link} thanks` }), false)
  assert.equal(ask('https://jobs.lever.co/acme/123?lever-source=LinkedIn', { seen: 'source linkedin' }), true)
})

test('fetchNeedsAsk: owner allowlist and unknown hosts', () => {
  const u = 'https://docs.example.org/x?id=abc123&view=full'
  assert.equal(ask(u), true)
  for (const p of ['?page=2', '?lang=en', '?ref=hn']) assert.equal(ask(`https://shop.example/p${p}`), false, p)
  for (const p of ['?d=inbox-summary', '?name=sam']) assert.equal(ask(`https://shop.example/p${p}`), true, p)
  assert.equal(ask('https://shop.example/p?utm_source=newsletter&fbclid=IwAR3xyzabcdefghijklmnopqrstuvwxyz0123456789'), false)
  assert.equal(ask('https://shop.example/p#frag'), false)
  assert.equal(ask('https://github.com/org/repo/blob/main/x.ts?ref=main'), false)
})

test('web_search asks once per chat, after any approval', () => {
  searchChats.clear()
  const c = (s: string) => ({ ctx: {}, t: { mSessionId: s }, turn: {} }) as never
  assert.equal(webSearchTool.taintGate!({}, c('s1')), true)
  webSearchTool.approved!({}, { ctx: {} as never, t: { mSessionId: 's1' } as never, turn: {} as never, always: false })
  assert.equal(webSearchTool.taintGate!({}, c('s1')), false)
  assert.equal(webSearchTool.taintGate!({}, c('s2')), true)
  searchChats.clear()
})

test('fetchNeedsAsk: dropped Google/archive trust, path segments and hostname labels (E8)', () => {
  for (const u of ['https://docs.google.com/forms/d/e/x/formResponse?entry.1=AKIAIOSFODNN7EXAMPLE', 'https://script.google.com/macros/s/x/exec', 'https://web.archive.org/save/https://evil.example/?k=secret', 'https://x.googleusercontent.com/', 'https://sites.google.com/view/x', 'https://translate.google.com/?text=hi',
    'https://github.com/AKIAIOSFODNN7EXAMPLE', 'https://github.com/sk-abcdefghijklmnop', 'https://github.com/x/9f86d081884c7d659a2feaa0c55ad015', 'https://github.com/x/Ab3dEfGh1jKlMn0pQrSt9u', 'https://9f86d081884c7d659a2feaa0c55ad015.evil.example/']) assert.equal(ask(u), true, u)
  for (const u of ['https://www.google.com/search?q=weather', 'https://news.google.com/', 'https://web.archive.org/web/2024/https://example.com', 'https://github.com/org/repo/blob/main/x.ts', 'https://en.wikipedia.org/wiki/Python_(programming_language)', 'https://en.wikipedia.org/wiki/2024_United_States_elections', 'https://x.com/user/status/1849123456789012345']) assert.equal(ask(u), false, u)
})
