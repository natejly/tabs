import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IntegrationItem } from '@boathouse/protocol'
import { approveReview, canRetrySignIn, reviewTools, signInAgain, signInForReview, signsIn, safeExternal, type ConnectDeps } from '../renderer/src/lib/integrations'

const SECRET = 'SENTINEL-client-secret-9f3'
const item = (o: Partial<IntegrationItem> = {}): IntegrationItem => ({ id: 'linear', name: 'Linear', description: 'Issues', category: 'work', icon: 'plug', homepage: 'https://linear.app', status: 'unverified', state: 'available', auth: { kind: 'oauth', client: 'dcr' }, redirectPorts: [48123], ...o })
const REVIEW = { step: 'review', name: 'Linear', hash: 'h1', ticket: 'tk1', tools: [{ name: 'get_issue', description: 'd', class: 'read' }] }

function fake(o: { finish?: Record<string, unknown> | Error; result?: { code: string; state: string; iss?: string; error?: string } } = {}) {
  const calls: { id: string; body: Record<string, unknown> }[] = []
  const listened: (number[] | undefined)[] = []
  const d: ConnectDeps = {
    async connectApp(id, body) {
      calls.push({ id, body })
      if (body.step === 'start') return { step: 'start', url: 'https://auth.example/authorize?x=1' }
      if (body.step === 'finish') { if (o.finish instanceof Error) throw o.finish; return o.finish ?? REVIEW }
      if (body.step === 'approve') return { step: 'done', id: 'linear' }
      return REVIEW
    },
    async oauthListen(ports) { listened.push(ports); return { redirectUri: 'http://127.0.0.1:48123/callback' } },
    async oauthResult() { return o.result ?? { code: 'c1', state: 's1' } },
  }
  return { d, calls, listened }
}

test('the chosen access variant goes in every call, and the entry decides the address (no url, name or token is sent)', async () => {
  const f = fake()
  const c = { variant: 'read-only' }
  const r = await signInForReview(f.d, item(), c)
  await approveReview(f.d, item(), c, r)
  assert.deepEqual(f.calls.map((x) => x.body.step), ['start', 'finish', 'approve'])
  for (const x of f.calls) { assert.equal(x.id, 'mcp:linear'); assert.equal(x.body.variant, 'read-only'); for (const k of ['url', 'name', 'token']) assert.ok(!(k in x.body), k) }
})

test('an entry that is not bring-your-own never sends a client id or secret, even if the dialog held one', async () => {
  const f = fake()
  await signInForReview(f.d, item(), { clientId: 'typed', clientSecret: SECRET })
  assert.ok(!JSON.stringify(f.calls).includes(SECRET))
  assert.ok(f.calls.every((x) => !('clientId' in x.body) && !('clientSecret' in x.body)))
})

test('a bring-your-own entry sends the client id and secret in start only', async () => {
  const f = fake()
  const i = item({ id: 'slack', byo: true, needs: 'vendor-app' })
  const r = await signInForReview(f.d, i, { clientId: ' A1 ', clientSecret: SECRET })
  await approveReview(f.d, i, { clientId: 'A1', clientSecret: SECRET }, r)
  const withSecret = f.calls.filter((x) => JSON.stringify(x.body).includes(SECRET))
  assert.deepEqual(withSecret.map((x) => x.body.step), ['start'])
  assert.equal(f.calls[0]!.body.clientId, 'A1')
})

test('the sign-in listens on the entry\'s pinned ports, and an entry with none passes undefined', async () => {
  const f = fake()
  await signInForReview(f.d, item({ redirectPorts: [48123, 48124] }), {})
  await signInForReview(f.d, item({ redirectPorts: undefined }), {})
  assert.deepEqual(f.listened, [[48123, 48124], undefined])
  assert.equal(f.calls[0]!.body.redirectUri, 'http://127.0.0.1:48123/callback')
})

test('approve carries the reviewed hash and ticket', async () => {
  const f = fake()
  await approveReview(f.d, item(), {}, { name: 'Linear', tools: [], hash: 'h-reviewed', ticket: 'tk-9' })
  assert.deepEqual(f.calls[0]!.body, { step: 'approve', hash: 'h-reviewed', ticket: 'tk-9' })
})

test('a failure on finish rejects with the message, so the dialog stays on the sign-in step; a browser error does too', async () => {
  await assert.rejects(signInForReview(fake({ finish: new Error('Sign-in expired') }).d, item(), {}), /Sign-in expired/)
  await assert.rejects(signInForReview(fake({ result: { code: '', state: '', error: 'access_denied' } }).d, item(), {}), /access_denied/)
  const f = fake({ result: { code: '', state: '', error: 'access_denied' } })
  await assert.rejects(signInForReview(f.d, item(), {}))
  assert.ok(!f.calls.some((x) => x.body.step === 'finish'), 'a refused sign-in never reaches finish')
})

test('a busy pinned port (the listener throws) reaches the dialog as an error and sends nothing', async () => {
  const f = fake()
  f.d.oauthListen = async () => { throw new Error('Port 48123 is in use') }
  await assert.rejects(signInForReview(f.d, item(), {}), /in use/)
  assert.equal(f.calls.length, 0)
})

test('an entry with no sign-in lists its tools with one call and no sign-in steps', async () => {
  const f = fake()
  const i = item({ auth: { kind: 'none' }, redirectPorts: undefined })
  assert.equal(signsIn(i), false)
  assert.equal(signsIn(item()), true)
  const r = await reviewTools(f.d, i, {})
  assert.equal(r.tools[0]!.class, 'read')
  assert.deepEqual(f.calls.map((x) => x.body), [{}])
  assert.equal(f.listened.length, 0)
})

test('Sign in again re-signs a lapsed connection without a review, on the entry\'s ports', async () => {
  const f = fake({ finish: { step: 'done' } })
  await signInAgain(f.d, item())
  assert.deepEqual(f.calls.map((x) => x.body.step), ['start', 'finish'])
  assert.deepEqual(f.listened, [[48123]])
})

test('an answer that is not a review is refused, not shown', async () => {
  const f = fake({ finish: { step: 'weird' } })
  await assert.rejects(signInForReview(f.d, item(), {}), /does not understand/)
})

test('Try again after a bring-your-own failure waits until the secret is retyped (the dialog clears it after each attempt)', async () => {
  const slack = item({ id: 'slack', byo: true, needs: 'vendor-app' })
  assert.equal(canRetrySignIn(slack, { clientId: 'cid', clientSecret: '' }), false, 'cleared secret: no retry')
  assert.equal(canRetrySignIn(slack, { clientId: '', clientSecret: SECRET }), false)
  assert.equal(canRetrySignIn(slack, { clientId: ' cid ', clientSecret: SECRET }), true, 'retyped: retry allowed')
  assert.equal(canRetrySignIn(item(), {}), true, 'a catalog client has nothing to retype')
  // what the retry would have sent: start with the client id only, after opening a listener
  const f = fake()
  await signInForReview(f.d, slack, { clientId: 'cid', clientSecret: '' })
  assert.equal(f.listened.length, 1)
  assert.equal(f.calls[0]!.body.clientSecret, undefined)
})

test('only an https address opens in the browser', () => {
  assert.equal(safeExternal('https://api.slack.com/apps'), 'https://api.slack.com/apps')
  for (const bad of ['http://x.example', 'javascript:alert(1)', 'file:///etc/passwd', '', undefined]) assert.equal(safeExternal(bad), null)
})
