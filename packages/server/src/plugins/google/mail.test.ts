import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mdToHtml, mdToText, optRecipients, rfc822 } from './mail.js'

const parts = (raw: string) => {
  const msg = Buffer.from(raw, 'base64url').toString('utf8')
  const [head, ...rest] = msg.split('\r\n\r\n')
  const boundary = /boundary="([^"]+)"/.exec(head!)![1]!
  const bodies = rest.join('\r\n\r\n').split(`--${boundary}`).filter((p) => /Content-Type/.test(p)).map((p) => {
    const [h, ...b] = p.trim().split('\r\n\r\n')
    return { type: /Content-Type: ([^;\r\n]+)/.exec(h!)![1], text: Buffer.from(b.join('').replace(/\r\n/g, ''), 'base64').toString('utf8') }
  })
  return { head: head!, bodies }
}

test('markdown-light renders safe HTML and readable text', () => {
  const md = 'Hi **Sam** and *you* <script>x()</script>\n\n- one & two\n- [site](https://ex.com/a?b=1&c=2) and [bad](javascript:alert(1)) and [x](http://a.b/"onmouseover="y)\n\nlast line\nsecond'
  const html = mdToHtml(md)
  assert.match(html, /<strong>Sam<\/strong>/)
  assert.match(html, /<em>you<\/em>/)
  assert.ok(!html.includes('<script>'))
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /<ul><li>one &amp; two<\/li><li><a href="https:\/\/ex\.com\/a\?b=1&amp;c=2">site<\/a>/)
  assert.ok(!/href="javascript/.test(html))
  assert.ok(!/onmouseover="/.test(html.replace(/&quot;/g, '')) || !/ onmouseover=/.test(html))
  assert.match(html, /last line<br>second/)
  const t = mdToText(md)
  assert.match(t, /^Hi Sam and you <script>x\(\)<\/script>/)
  assert.match(t, /- one & two\n- site \(https:\/\/ex\.com\/a\?b=1&c=2\)/)
})

test('rfc822: multipart/alternative, Cc and Bcc headers, no header injection', () => {
  const { head, bodies } = parts(rfc822(['a@x.com'], 'Hi\r\nBcc: evil@x.com', 'Body **b**', { cc: ['c@x.com'], bcc: ['d@x.com'] }))
  assert.match(head, /^To: a@x\.com\r\nCc: c@x\.com\r\nBcc: d@x\.com\r\nSubject: Hi Bcc: evil@x\.com\r\n/)
  assert.equal((head.match(/^Bcc:/gm) ?? []).length, 1)
  assert.match(head, /Content-Type: multipart\/alternative/)
  assert.deepEqual(bodies.map((b) => b.type), ['text/plain', 'text/html'])
  assert.equal(bodies[0]!.text, 'Body b')
  assert.match(bodies[1]!.text, /<strong>b<\/strong>/)
  assert.ok(!/^(Cc|Bcc):/m.test(parts(rfc822(['a@x.com'], 's', 'b')).head))
})

test('optRecipients: empty is none, bad address or header text throws', () => {
  assert.deepEqual(optRecipients(undefined, 'cc'), [])
  assert.deepEqual(optRecipients('', 'cc'), [])
  assert.deepEqual(optRecipients('a@x.com, b@y.org', 'cc'), ['a@x.com', 'b@y.org'])
  assert.throws(() => optRecipients('a@x.com\r\nBcc: e@x.com', 'cc'), /plain email/)
  assert.throws(() => optRecipients('nope', 'bcc'), /"bcc"/)
})
