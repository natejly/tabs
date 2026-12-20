import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { startLoopback } from './loopback'

const get = (port: number, path: string, host?: string): Promise<number> => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port, path, headers: host ? { host } : {} }, (r) => { r.resume(); res(r.statusCode ?? 0) }).on('error', rej)
})

// sec-1-06: the OAuth listener answers only its own Host, so a page rebound to 127.0.0.1 cannot reach it.
test('loopback listener refuses a request whose Host is not 127.0.0.1:<port>, and a good callback still works', async () => {
  const l = await startLoopback(10_000)
  const port = Number(new URL(l.redirectUri).port)
  for (const h of ['evil.example', `evil.example:${port}`, `localhost:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `[::1]:${port}`]) assert.equal(await get(port, '/callback?code=x&state=y', h), 421, h)
  assert.equal(await get(port, '/callback?code=abc&state=st'), 200)
  assert.deepEqual(await l.result, { code: 'abc', state: 'st' })
})
