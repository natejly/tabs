import http from 'node:http'

export interface Callback { code: string; state: string; /** RFC 9207: the issuer the response says it came from. */ iss?: string; /** The server's error code (the response carried a state, so the caller can still check `iss`). */ error?: string }
/** One-shot OAuth redirect listener on 127.0.0.1 (with a state set, by argument or expectState, a callback carrying another state is answered 400 and ignored): resolves with the first /callback's code, state and iss (an error response that has a state resolves too, with `error`); closes after one request or `ms`. */
export async function startLoopback(ms = 300_000, expectedState?: string): Promise<{ redirectUri: string; result: Promise<Callback>; close(): void; expectState(state: string): void }> {
  let expected = expectedState
  let done: (v: Callback) => void
  let fail: (e: Error) => void
  const result = new Promise<Callback>((res, rej) => ((done = res), (fail = rej)))
  result.catch(() => {}) // callers that never wait must not crash on timeout
  const server = http.createServer((req, res) => {
    // DNS rebinding: a page on another name that resolves here sends its own Host. Only the address the browser was told to use (127.0.0.1:port) is answered.
    if (req.headers.host !== `127.0.0.1:${(server.address() as { port: number } | null)?.port}`) return void res.writeHead(421).end()
    const u = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (u.pathname !== '/callback') return void res.writeHead(404).end()
    // A stray request (another local page) whose state is not the one this sign-in started with is refused and ignored: the listener keeps waiting.
    if (expected !== undefined && u.searchParams.get('state') !== expected) return void res.writeHead(400).end()
    const err = u.searchParams.get('error')
    const code = u.searchParams.get('code')
    const state = u.searchParams.get('state')
    const iss = u.searchParams.get('iss') ?? undefined
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Tabs</title><body style="font:16px system-ui;padding:3rem">You can close this tab and return to Tabs.</body>')
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    if (err && state) done({ code: '', state, error: err, ...(iss !== undefined ? { iss } : {}) })
    else if (err || !code || !state) fail(new Error(err ? `Sign-in failed: ${err}` : 'Sign-in returned no code'))
    else done({ code, state, ...(iss !== undefined ? { iss } : {}) })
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
  return { redirectUri: `http://127.0.0.1:${(server.address() as { port: number }).port}/callback`, result, close, expectState: (s) => { expected = s } }
}
