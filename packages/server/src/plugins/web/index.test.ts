import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { pdf } from '../../uploads/fixtures/make-fixtures.js'
import { braveSearch, fetchPage, hostOnPrivateDnsAllowlist, isBlockedIp, isCampusPrivateIp, htmlToText, pagesOf, privateDnsBlocked, webFetchTool } from './tools.js'

test('isBlockedIp: private, loopback, link-local, ULA, mapped, CGNAT, unspecified', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::7f00:1', '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '0:0:0:0:0:ffff:7f00:1'])
    assert.ok(isBlockedIp(ip), ip)
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808', '64:ff9b::808:808']) assert.ok(!isBlockedIp(ip), ip)
})

test('fetchPage rejects non-http(s), literal private IPs, localhost names, and loopback servers (after DNS)', async () => {
  const srv = http.createServer((_q, r) => r.end('secret')).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const port = (srv.address() as { port: number }).port
  try {
    await assert.rejects(fetchPage('file:///etc/passwd'), /http/)
    await assert.rejects(fetchPage('ftp://example.com/'), /http/)
    await assert.rejects(fetchPage(`http://127.0.0.1:${port}/`), /private|blocked/i)
    await assert.rejects(fetchPage(`http://[::1]:${port}/`), /private|blocked/i)
    await assert.rejects(fetchPage('http://169.254.169.254/latest/meta-data'), /private|blocked/i)
    await assert.rejects(fetchPage(`http://localhost:${port}/`), /private|blocked/i) // resolves to loopback
  } finally { srv.close() }
})

test('fetchPage: split-DNS private block names the host and says the page was not read', async () => {
  await assert.rejects(
    fetchPage('https://www.cs.example.edu/notes.pdf', { resolve: async () => [{ address: '10.0.0.5', family: 4 }] }),
    (e: Error) => e.message.startsWith('Blocked:') && e.message.includes('www.cs.example.edu') && e.message.includes('not read'),
  )
})

test('private DNS allowlist: yale.edu and subdomains only, exact suffix', () => {
  for (const h of ['yale.edu', 'YALE.EDU', 'yale.edu.', 'cs.yale.edu', 'www.cs.yale.edu', 'canvas.yale.edu'])
    assert.ok(hostOnPrivateDnsAllowlist(h), h)
  for (const h of ['notyale.edu', 'evilyale.edu', 'yale.edu.evil.com', 'yale.com', 'csyale.edu', 'edu', 'example.edu', '10.0.0.5', '192.168.1.1', '127.0.0.1', 'localhost', ''])
    assert.ok(!hostOnPrivateDnsAllowlist(h), h)
  assert.ok(hostOnPrivateDnsAllowlist('notes.cs.example.edu', ['example.edu']))
  assert.ok(!hostOnPrivateDnsAllowlist('notes.cs.yale.edu', ['example.edu']))
})

test('isCampusPrivateIp: RFC1918, CGNAT, ULA only', () => {
  for (const ip of ['10.0.0.5', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '100.127.0.1', 'fd12::1', 'fc00::1', '::ffff:10.0.0.1', '::ffff:c0a8:1', '64:ff9b::a00:5'])
    assert.ok(isCampusPrivateIp(ip), ip)
  for (const ip of ['127.0.0.1', '0.0.0.0', '169.254.169.254', '169.254.1.1', '224.0.0.1', '8.8.8.8', '1.1.1.1', '172.32.0.1', '::1', '::', 'fe80::1', '::ffff:127.0.0.1', '::ffff:a9fe:a9fe', '64:ff9b::7f00:1', '2002:7f00:1::', '2002:0a00:1::'])
    assert.ok(!isCampusPrivateIp(ip), ip)
})

test('privateDnsBlocked: allowlisted campus DNS is let through; loopback, link-local, metadata, other hosts and IP literals are not', () => {
  const rfc = [{ address: '10.0.0.5' }]
  const mixed = [{ address: '8.8.8.8' }, { address: '10.0.0.5' }]
  const loop = [{ address: '127.0.0.1' }]
  const meta = [{ address: '169.254.169.254' }]
  const link = [{ address: '169.254.1.1' }]
  const pub = [{ address: '8.8.8.8' }]
  const rebind = [{ address: '10.0.0.5' }, { address: '127.0.0.1' }]
  assert.equal(privateDnsBlocked('www.cs.yale.edu', rfc), false)
  assert.equal(privateDnsBlocked('yale.edu', rfc), false)
  assert.equal(privateDnsBlocked('yale.edu', mixed), false)
  assert.equal(privateDnsBlocked('canvas.yale.edu', [{ address: '192.168.10.4' }]), false)
  assert.equal(privateDnsBlocked('www.cs.yale.edu', loop), true)
  assert.equal(privateDnsBlocked('www.cs.yale.edu', meta), true)
  assert.equal(privateDnsBlocked('www.cs.yale.edu', link), true)
  assert.equal(privateDnsBlocked('www.cs.yale.edu', rebind), true)
  assert.equal(privateDnsBlocked('www.cs.example.edu', rfc), true)
  assert.equal(privateDnsBlocked('notyale.edu', rfc), true)
  assert.equal(privateDnsBlocked('evilyale.edu', rfc), true)
  assert.equal(privateDnsBlocked('yale.edu.evil.com', rfc), true)
  assert.equal(privateDnsBlocked('10.0.0.5', rfc), true)
  assert.equal(privateDnsBlocked('192.168.1.1', [{ address: '192.168.1.1' }]), true)
  assert.equal(privateDnsBlocked('example.com', pub), false)
})

test('fetchPage: a yale.edu campus-DNS address is not blocked; loopback, metadata and IP literals still are', async () => {
  await assert.rejects(
    fetchPage('https://www.cs.yale.edu/notes.pdf', { resolve: async () => [{ address: '127.0.0.1', family: 4 }] }),
    (e: Error) => e.message.startsWith('Blocked:') && e.message.includes('www.cs.yale.edu') && e.message.includes('not read'),
  )
  await assert.rejects(
    fetchPage('https://www.cs.yale.edu/latest', { resolve: async () => [{ address: '169.254.169.254', family: 4 }] }),
    /private|blocked/i,
  )
  await assert.rejects(fetchPage('http://10.0.0.5/notes.pdf'), /private|blocked/i)
  await assert.rejects(
    fetchPage('https://notyale.edu/notes.pdf', { resolve: async () => [{ address: '10.0.0.5', family: 4 }] }),
    (e: Error) => e.message.startsWith('Blocked:') && e.message.includes('notyale.edu'),
  )
})

test('fetchPage: a redirect to a private address is refused', async () => {
  // public-looking lookups are stubbed so no network is needed; the redirect target is re-validated
  const srv = http.createServer((_q, r) => { r.statusCode = 302; r.setHeader('location', 'http://127.0.0.1:1/'); r.end() }).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const port = (srv.address() as { port: number }).port
  try {
    await assert.rejects(fetchPage(`http://good.test:${port}/`, { resolve: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivateForTest: true }), /private|blocked/i)
  } finally { srv.close() }
})

test('fetchPage reads text from an allowed address and strips html', async () => {
  const srv = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<html><script>x()</script><style>a{}</style><h1>Hello</h1><p>World &amp; co</p></html>') }).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const port = (srv.address() as { port: number }).port
  try {
    assert.equal(await fetchPage(`http://good.test:${port}/`, { resolve: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivateForTest: true }), 'Hello\n\nWorld & co')
  } finally { srv.close() }
})

const local = { resolve: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivateForTest: true }
async function serve(type: string, body: Buffer | string, check: (u: string) => Promise<void>) {
  const srv = http.createServer((_q, r) => { r.setHeader('content-type', type); r.end(body) }).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  try { await check(`http://good.test:${(srv.address() as { port: number }).port}/`) } finally { srv.close() }
}

test('fetchPage reads the text of a PDF', () => serve('application/pdf', pdf(['Hello page one', 'Second page text']), async (u) => {
  const t = await fetchPage(u, local)
  assert.match(t, /Hello page one/)
  assert.match(t, /Second page text/)
}))
test('fetchPage: a corrupt, a scanned and a password-protected PDF give plain errors', async () => {
  await serve('application/pdf', Buffer.from('%PDF-1.4\ngarbage'), (u) => assert.rejects(fetchPage(u, local), /Couldn't read that PDF/))
  await serve('application/pdf', pdf([null]), (u) => assert.rejects(fetchPage(u, local), /no readable text; it may be a scan/))
  await serve('application/pdf', pdf(['secret'], true), (u) => assert.rejects(fetchPage(u, local), /password-protected/))
})
test('fetchPage: a PDF over the ceiling is refused without parsing; other types keep the old cap', async () => {
  await serve('application/pdf', Buffer.alloc(21 * 1_048_576, 1), (u) => assert.rejects(fetchPage(u, local), /too large to read here \(over 20 MB\)/))
  await serve('image/png', Buffer.from('x'), (u) => assert.rejects(fetchPage(u, local), /Can't read this kind of content \(image\/png\)/))
  await serve('text/plain', 'a'.repeat(1_500_000), async (u) => assert.ok((await fetchPage(u, local)).startsWith('a'.repeat(20_000) + '\n')))
})
test('fetchPage: a cut page says so and offset returns the next window', async () => {
  const body = Array.from({ length: 5000 }, (_, i) => `w${String(i).padStart(4, '0')}`).join(' ') // 5000 words, 29 999 chars
  await serve('text/plain', body, async (u) => {
    const a = await fetchPage(u, local)
    assert.match(a, /\n\[truncated: showing characters 0-20000 of 29999\. Call again with offset=20000 for more\.\]$/)
    assert.equal(a.replace(/\n\[truncated:.*$/, ''), body.slice(0, 20_000))
    const b = await fetchPage(u, { ...local, offset: 20_000 })
    assert.equal(b, body.slice(20_000)) // last window: no marker
    assert.match(await fetchPage(u, { ...local, offset: 99_999 }), /past the end/)
  })
  await serve('text/plain', 'short', async (u) => assert.equal(await fetchPage(u, local), 'short'))
})
test('web_fetch: offset is an optional integer; run passes it through', () => {
  assert.equal((webFetchTool.properties.offset as { type: string }).type, 'integer')
  assert.deepEqual(webFetchTool.required, ['url'])
})

const book = pdf(Array.from({ length: 400 }, (_, i) => `Chapter note on page ${i + 1} ${'lorem ipsum '.repeat(10)}`))
test('fetchPage: a long PDF without a range says the page count and how to ask for more', () => serve('application/pdf', book, async (u) => {
  const t = await fetchPage(u, local)
  assert.match(t, /--- page 1 ---/)
  assert.doesNotMatch(t, /full file is attached/)
  const n = /\[Pages 1-(\d+) of 400\..*pages "(\d+)-(\d+)"/.exec(t)
  assert.ok(n, t.slice(-300))
  assert.equal(Number(n[2]), Number(n[1]) + 1)
}))
test('fetchPage: pages picks a range, page 339 of 400 in one call', () => serve('application/pdf', book, async (u) => {
  const t = await fetchPage(u, { ...local, pages: [339, 339] })
  assert.match(t, /--- page 339 ---\n\nChapter note on page 339 /)
  assert.doesNotMatch(t, /page 1 ---|page 338 ---|page 340 ---/)
  const r = await fetchPage(u, { ...local, pages: [338, 340] })
  for (const p of [338, 339, 340]) assert.match(r, new RegExp(`--- page ${p} ---`))
  assert.match(r, /Pages 338-340 of 400/)
  assert.match(await fetchPage(u, { ...local, pages: [399, 410] }), /--- page 400 ---[\s\S]*Pages 399-400 of 400/) // the end is clamped
}))
test('fetchPage: one PDF page over the 20,000-character reading size comes back whole; past the ceiling it is cut and says so', async () => {
  const lines = (n: number) => `${'lorem ipsum lorem ipsum lorem ipsum lorem ipsum lorem ipsum lorem ipsum\n'.repeat(n)}THE-END`
  const big = pdf([lines(900), 'page two'], false, 0.01)
  await serve('application/pdf', big, async (u) => {
    const t = await fetchPage(u, local)
    assert.ok(t.length > 60_000, `got ${t.length}: ${t.slice(0, 200)}`)
    assert.match(t, /ipsum\s*THE-END/, 'the tail of the page is there')
    assert.doesNotMatch(t, /--- page 2 ---/)
    assert.match(t, /\[Page 1 of 2\. For more, call web_fetch again with the same url and pages "2-2"/)
    assert.match(await fetchPage(u, { ...local, pages: [1, 1] }), /THE-END/)
  })
  await serve('application/pdf', pdf([lines(3000)], false, 0.001), async (u) => {
    const t = await fetchPage(u, local)
    assert.doesNotMatch(t, /THE-END/)
    assert.match(t, /Page 1 was cut at 200,000 characters/)
  })
})
test('fetchPage: a page past the end names the page count', () => serve('application/pdf', book, async (u) => {
  await assert.rejects(fetchPage(u, { ...local, pages: [401, 401] }), /This PDF has 400 pages/)
}))
test('fetchPage: pages on a page that is not a PDF is ignored with a note', () => serve('text/plain', 'hello', async (u) => {
  assert.match(await fetchPage(u, { ...local, pages: [2, 3] }), /^hello\n\n\[page and pages only apply to PDFs/)
  assert.equal(await fetchPage(u, local), 'hello')
}))
test('web_fetch page/pages: same forms as attachment_read, bad ones refused before any fetch', async () => {
  assert.equal(pagesOf({}), undefined)
  assert.deepEqual(pagesOf({ page: 339 }), [339, 339])
  assert.deepEqual(pagesOf({ pages: '3' }), [3, 3])
  assert.deepEqual(pagesOf({ pages: '338-340' }), [338, 340])
  assert.deepEqual(pagesOf({ page: 2, pages: '5-6' }), [5, 6])
  assert.throws(() => pagesOf({ pages: 'abc' }), /pages looks like "3" or "1-5"/)
  assert.throws(() => pagesOf({ page: 0 }), /page is a PDF page number/)
  await assert.rejects(webFetchTool.run({ url: 'http://example.test/x.pdf', pages: '9-2' }, { signal: new AbortController().signal } as never), /pages looks like/)
  assert.deepEqual(Object.keys(webFetchTool.properties), ['url', 'page', 'pages', 'offset'])
  assert.deepEqual(webFetchTool.required, ['url'])
})

test('htmlToText', () => assert.equal(htmlToText('<b>a</b>\n\n  <i>b</i>'), 'a b'))

test('braveSearch formats results and sends the token', async () => {
  let seen: any
  const f = (async (u: string, init: any) => ((seen = { u, h: init.headers }), new Response(JSON.stringify({ web: { results: [{ title: 'T', url: 'https://x.test', description: 'D <strong>b</strong>' }] } })))) as unknown as typeof fetch
  assert.equal(await braveSearch('cats', 'bk', f), 'T\nhttps://x.test\nD b')
  assert.match(seen.u, /^https:\/\/api\.search\.brave\.com\/res\/v1\/web\/search\?q=cats/)
  assert.equal(seen.h['X-Subscription-Token'], 'bk')
})

test('fetchPage aborts on the signal and on the total deadline (a server that trickles forever)', async () => {
  const srv = http.createServer((_q, r) => { r.setHeader('content-type', 'text/plain'); r.write('x'); const t = setInterval(() => r.write('x'), 50); r.on('close', () => clearInterval(t)) }).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const o = { resolve: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivateForTest: true }
  const url = `http://good.test:${(srv.address() as { port: number }).port}/`
  try {
    const ac = new AbortController()
    const t0 = Date.now()
    setTimeout(() => ac.abort(), 150)
    await assert.rejects(fetchPage(url, { ...o, signal: ac.signal }), /Cancelled/)
    assert.ok(Date.now() - t0 < 1500)
    const t1 = Date.now()
    await assert.rejects(fetchPage(url, { ...o, deadlineMs: 200 }), /too long/)
    assert.ok(Date.now() - t1 < 1500)
    const pre = new AbortController(); pre.abort()
    await assert.rejects(fetchPage(url, { ...o, signal: pre.signal }), /Cancelled/)
  } finally { srv.closeAllConnections(); srv.close() }
})

test('fetchPage: a literal "--- page N ---" line ending a PDF page does not shift the pages', () => serve('application/pdf', pdf(['one', 'two', 'Heading\n--- page 99 ---', 'four']), async (u) => {
  const t = await fetchPage(u, { ...local, pages: [3, 4] })
  assert.match(t, /--- page 3 ---\n\nHeading\n--- page 99 ---\n\n--- page 4 ---\n\nfour/)
  assert.match(await fetchPage(u, { ...local, pages: [4, 4] }), /--- page 4 ---\n\nfour/)
  assert.match(await fetchPage(u, local), /--- page 4 ---\n\nfour/)
}))

test('htmlToText keeps links, block lines and numeric entities', () => {
  assert.equal(htmlToText('<p>Read <a href="https://x.test/a">the docs</a></p><pre>a\nb</pre><p>it&#8217;s &#x41; &mdash; ok</p>'), 'Read the docs (https://x.test/a)\n\na\nb\n\nit’s A — ok')
})

test('fetchPage: a page cut at 1 MB drops the unclosed script and says so; the charset is honoured', async () => {
  const o = { resolve: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivateForTest: true }
  await serve('text/html', '<p>hello</p><script>' + 'x'.repeat(1_100_000), async (u) => {
    const t = await fetchPage(u, o)
    assert.match(t, /^hello\n\[The page was cut at 1 MB/)
    assert.ok(!t.includes('xxxx'))
  })
  await serve('text/html; charset=iso-8859-1', Buffer.from('caf\xe9', 'latin1'), async (u) => assert.equal(await fetchPage(u, o), 'café'))
})

test('braveSearch gives up after its own timeout, not only the turn signal', async () => {
  let sig: AbortSignal | undefined
  await braveSearch('q', 'k', (async (_u: string, init: any) => { sig = init.signal; return new Response('{}') }) as unknown as typeof fetch, new AbortController().signal)
  assert.ok(sig && !sig.aborted)
  const ac = new AbortController(); ac.abort()
  await braveSearch('q', 'k', (async (_u: string, init: any) => { sig = init.signal; return new Response('{}') }) as unknown as typeof fetch, ac.signal)
  assert.ok(sig!.aborted)
})
