import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NET_ALLOW_MAX, isPageHash, pageCsp, typeOf, withNetAllowed } from '../shared/htmlPage'
import { SNIPPET_CSP, MAX_SNIPPET, parseSnippetUrl, registerSnippet, snippetHtml } from '../main/canvas'

const directives = (csp: string): Map<string, string[]> => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map((d) => [d[0]!, d.slice(1)] as const))
const LOCAL = new Set(["'self'", 'data:', 'blob:', "'unsafe-inline'", "'unsafe-eval'", "'none'"])

test('a file page without the internet: every request type stays on the page, data: and blob:', () => {
  const d = directives(pageCsp(false))
  assert.deepEqual(d.get('default-src'), ["'none'"])
  for (const k of ['script-src', 'style-src', 'img-src', 'media-src', 'font-src', 'connect-src', 'frame-src', 'worker-src', 'child-src', 'manifest-src', 'object-src']) {
    assert.ok(d.has(k), `${k} is set`)
    for (const v of d.get(k)!) assert.ok(LOCAL.has(v), `${k} allows ${v}`) // no http:, https:, ws:, * or host
  }
  assert.deepEqual(d.get('form-action'), ["'none'"])
  assert.deepEqual(d.get('base-uri'), ["'none'"])
  assert.doesNotMatch(pageCsp(false), /https?:|wss?:|\*/)
})
test('the page the owner gave the internet has no sibling files, and still no plugins or base', () => {
  const d = directives(pageCsp(true))
  assert.ok(d.get('default-src')!.includes('https:'))
  assert.deepEqual(d.get('object-src'), ["'none'"])
  assert.deepEqual(d.get('base-uri'), ["'none'"])
})
test('which responses carry a document policy is by content type, so a script or image is never mistaken for one', () => {
  for (const n of ['a.html', 'a.HTM', 'a.svg', 'a.xml']) assert.match(typeOf(n), /html|svg|xml/)
  assert.doesNotMatch(typeOf('a.pdf'), /html|svg|xml/)
})
test('the internet answers are kept by page hash, newest last, capped, and a bad entry is dropped', () => {
  const h = (n: number) => n.toString(16).padStart(64, '0')
  assert.ok(isPageHash(h(1)) && !isPageHash('abc') && !isPageHash(h(10).toUpperCase()) && !isPageHash(5))
  assert.deepEqual(withNetAllowed([h(1)], h(2), true), [h(1), h(2)])
  assert.deepEqual(withNetAllowed([h(1), h(2)], h(1), true), [h(2), h(1)])
  assert.deepEqual(withNetAllowed([h(1), h(2)], h(1), false), [h(2)])
  assert.deepEqual(withNetAllowed(['junk', h(1)], h(2), true), [h(1), h(2)])
  const many = Array.from({ length: NET_ALLOW_MAX + 5 }, (_, i) => h(i))
  assert.equal(withNetAllowed(many, h(9999), true).length, NET_ALLOW_MAX)
})

test('an html preview block is served from its own sandbox policy: scripts run, nothing goes out', () => {
  const d = directives(SNIPPET_CSP)
  assert.deepEqual(d.get('default-src'), ["'none'"])
  assert.ok(d.get('script-src')!.includes("'unsafe-inline'"))
  for (const [k, v] of d) for (const s of v) assert.ok(LOCAL.has(s), `${k} allows ${s}`)
  assert.deepEqual(d.get('connect-src'), ["'none'"])
  assert.deepEqual(d.get('frame-src'), ["'none'"])
  assert.deepEqual(d.get('form-action'), ["'none'"])
})
test('a preview block is registered once per content, refused when it is not text or too big, and only a real address resolves', () => {
  const u = registerSnippet('<p>hi</p><script>1</script>')!
  assert.match(u, /^canvas:\/\/s\/[a-f0-9]{32}\/1$/)
  assert.equal(registerSnippet('<p>hi</p><script>1</script>'), u)
  assert.equal(snippetHtml(parseSnippetUrl(u)!), '<p>hi</p><script>1</script>')
  assert.equal(registerSnippet('x'.repeat(MAX_SNIPPET + 1)), null)
  for (const bad of [null, 5, {}, undefined]) assert.equal(registerSnippet(bad), null)
  for (const bad of ['canvas://s/abc/1', `${u}?x`, `${u}/..`, u.replace('/1', '/2'), u.toUpperCase()]) assert.equal(parseSnippetUrl(bad), null, bad)
  for (let i = 0; i < 120; i++) registerSnippet(`<p>${i}</p>`)
  assert.equal(snippetHtml(parseSnippetUrl(u)!), undefined) // the oldest fall out
})
