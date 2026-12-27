import type { ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron, type Page } from '@playwright/test'
import { expect, shownChat, test } from '../fixtures'
import { isMainUrl } from '../mainWindow'
import { spawnServer } from '../serverProc'
import { shotsDir } from '../shots'

// Another program (a web project) has the port when the app starts. The app asks it who it is, never sends it the key, names it to the owner, and connects once the real server is there.
test('a web project on the port is named and never given the key; Try again connects to the real server', async ({ theme, size }, info) => {
  const here = dirname(fileURLToPath(import.meta.url))
  const root = mkdtempSync(join(tmpdir(), 'boathouse-e2e-port-'))
  const data = join(root, 'data'); mkdirSync(data, { recursive: true })
  const got: string[] = []
  const site = createServer((q, s) => { got.push(`${q.method} ${q.url!.replace(/=.*/, '')} ${q.headers.authorization ?? 'no key'}`); s.setHeader('content-type', 'text/html').end('<!doctype html><title>My site</title>') })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  const port = (site.address() as AddressInfo).port
  const closeSite = () => new Promise<void>((r) => { site.closeAllConnections(); site.close(() => r()) })
  const envs = (p: number) => ({ PORT: String(p), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: '', CLAUDE_KEY: '', OPENAI_API_KEY: '', FIREWORKS_API_KEY: '' })
  let server: ChildProcess | undefined
  const up = async (p: number) => {
    server = spawnServer(join(here, '../../../server'), envs(p))
    await expect.poll(() => fetch(`http://localhost:${p}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true)
  }
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined
  try {
    // A data folder that has been used before, so there is a key to send.
    const spare = await new Promise<number>((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)) }) })
    await up(spare)
    const { token } = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')) as { token: string }
    const call = async (method: string, path: string, body?: unknown): Promise<any> => (await fetch(`http://localhost:${spare}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()
    await call('POST', '/api/onboarding/complete')
    await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), theme })
    const first = server!
    await new Promise((r) => { first.once('exit', r); first.kill() })

    app = await electron.launch({ args: [join(here, '../..'), `--user-data-dir=${join(root, 'user')}`], env: { ...process.env, ...envs(port), BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1' } })
    // The question is a native box: note what it says and answer it from here (the app gives the port 4 s before it asks).
    await app.evaluate(({ dialog }) => {
      const g = globalThis as unknown as { asked: unknown[]; answer?: (n: number) => void }
      g.asked = []
      dialog.showMessageBox = ((o: unknown) => { g.asked.push(o); return new Promise((r) => { g.answer = (n) => r({ response: n, checkboxChecked: false }) }) }) as typeof dialog.showMessageBox
    })
    const asked = () => app!.evaluate(() => (globalThis as unknown as { asked: { message: string; detail: string; buttons: string[] }[] }).asked)
    await expect.poll(async () => (await asked()).length, { timeout: 20_000 }).toBe(1)
    const [q] = await asked()
    expect(q!.message).toBe('Tabs could not start its server')
    expect(q!.detail).toMatch(new RegExp(`^Another program( \\(\\S+, process ${process.pid}\\))? is using port ${port}, which Tabs needs\\. Close it, then try again\\.$`))
    expect(q!.buttons).toEqual(['Try again', 'Quit'])
    let page: Page | undefined
    await expect.poll(() => !!(page = app!.windows().find((p) => p.url() && p.url() !== 'about:blank' && isMainUrl(p.url()))), { timeout: 30_000 }).toBe(true)
    await app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(w!, h!) }, [size.width, size.height])
    await page!.screenshot({ path: join(shotsDir('fix-check-server-before-connecting'), `${info.project.name}-waiting.png`) })
    expect([...new Set(got)]).toEqual(['GET /health?proof no key'])

    await closeSite()
    await up(port)
    await app.evaluate(() => (globalThis as unknown as { answer: (n: number) => void }).answer(0))
    await expect(shownChat(page!).root).toBeVisible({ timeout: 20_000 })
    expect((await asked()).length).toBe(1)
    expect([...new Set(got)]).toEqual(['GET /health?proof no key'])
    await page!.screenshot({ path: join(shotsDir('fix-check-server-before-connecting'), `${info.project.name}.png`) })
  } finally {
    server?.kill()
    if (site.listening) await closeSite()
    await Promise.race([app?.close().catch(() => {}), new Promise((r) => setTimeout(r, 15_000))])
    rmSync(root, { recursive: true, force: true })
  }
})
