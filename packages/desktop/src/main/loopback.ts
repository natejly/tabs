import http from 'node:http'

/** One-shot OAuth redirect listener on 127.0.0.1: resolves with the first /callback's code+state; closes after one request or `ms`. */
export async function startLoopback(ms = 300_000): Promise<{ redirectUri: string; result: Promise<{ code: string; state: string }>; close(): void }> {
  let done: (v: { code: string; state: string }) => void
  let fail: (e: Error) => void
  const result = new Promise<{ code: string; state: string }>((res, rej) => ((done = res), (fail = rej)))
  result.catch(() => {}) // callers that never wait must not crash on timeout
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (u.pathname !== '/callback') return void res.writeHead(404).end()
    const err = u.searchParams.get('error')
    const code = u.searchParams.get('code')
    const state = u.searchParams.get('state')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Boathouse</title><body style="font:16px system-ui;padding:3rem">You can close this tab and return to Boathouse.</body>')
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    if (err || !code || !state) fail(new Error(err ? `Sign-in failed: ${err}` : 'Sign-in returned no code'))
    else done({ code, state })
  })
  const timer = setTimeout(() => {
    server.close()
    server.closeAllConnections()
    fail(new Error('Sign-in timed out'))
  }, ms)
  timer.unref()
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const close = () => {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    fail(new Error('Sign-in was restarted')) // no-op once settled
  }
  return { redirectUri: `http://127.0.0.1:${(server.address() as { port: number }).port}/callback`, result, close }
}
