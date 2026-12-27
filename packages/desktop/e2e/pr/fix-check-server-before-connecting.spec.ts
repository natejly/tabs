import type { ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

const here = dirname(fileURLToPath(import.meta.url))
const freePort = () => new Promise<number>((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)) }) })
/** A web project: a page for every request, and a note of each one with the key it carried. Not noted: another copy of Tabs on this computer that looks for a new web server's icon, without a key. */
function webProject() {
  const got: string[] = []
  const site = createServer((q, s) => { if (q.url !== '/favicon.ico' || q.headers.authorization) got.push(`${q.method} ${q.url!.replace(/=.*/, '')} ${q.headers.authorization ?? 'no key'}`); s.setHeader('content-type', 'text/html').end('<!doctype html><title>My site</title>') })
  return {
    got,
    open: (port: number, host = '127.0.0.1') => new Promise<number>((r, no) => { site.once('error', no).listen(port, host, () => r((site.address() as AddressInfo).port)) }),
    close: () => new Promise<void>((r) => { site.closeAllConnections(); site.close(() => r()) }),
  }
}

/** A data folder that has been used before (so there is a key to send), with its server and the app on `port` when asked for. */
async function computer(theme: string, size: { width: number; height: number }) {
  const root = mkdtempSync(join(tmpdir(), 'boathouse-e2e-port-'))
  const data = join(root, 'data'); mkdirSync(data, { recursive: true })
  const envs = (p: number) => ({ PORT: String(p), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: '', CLAUDE_KEY: '', OPENAI_API_KEY: '', FIREWORKS_API_KEY: '' })
  let server: ChildProcess | undefined, app: Awaited<ReturnType<typeof electron.launch>> | undefined, at = 0
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const { token } = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')) as { token: string }
    return (await fetch(`http://127.0.0.1:${at}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()
  }
  const up = async (p: number) => {
    at = p
    server = spawnServer(join(here, '../../../server'), envs(p))
    await expect.poll(() => fetch(`http://127.0.0.1:${p}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true)
  }
  const down = async () => { const s = server!; await new Promise((r) => { s.once('exit', r); s.kill() }) }
  const c = {
    call, up, down,
    /** Starts the app, on another data folder with `home` as its home server when that is given. Its port question is a native box: what it says is noted, and `answer` answers it. */
    async launch(port: number, home?: string) {
      const other = join(root, 'other')
      if (home) { // paired with it, as the settings file says it
        const { token } = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')) as { token: string }
        mkdirSync(other)
        writeFileSync(join(other, 'settings.json'), JSON.stringify({ remoteServer: { url: home, token } }))
      }
      const a = app = await electron.launch({ args: [join(here, '../..'), `--user-data-dir=${join(root, 'user')}`], env: { ...process.env, ...envs(port), ...(home && { BOATHOUSE_DATA_ROOT: other }), BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1' } })
      await a.evaluate(({ dialog }) => {
        const g = globalThis as unknown as { asked: unknown[]; answer?: (n: number) => void }
        g.asked = []
        dialog.showMessageBox = ((o: unknown) => { g.asked.push(o); return new Promise((r) => { g.answer = (n) => r({ response: n, checkboxChecked: false }) }) }) as typeof dialog.showMessageBox
      })
      const page = async () => {
        let page: Page | undefined
        await expect.poll(() => !!(page = a.windows().find((p) => p.url() && p.url() !== 'about:blank' && isMainUrl(p.url()))), { timeout: 30_000 }).toBe(true)
        await a.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(w!, h!) }, [size.width, size.height])
        return page!
      }
      return {
        page,
        asked: () => a.evaluate(() => (globalThis as unknown as { asked: { message: string; detail: string; buttons: string[] }[] }).asked),
        /** What a canvas frame in the window would get. */
        canvas: () => a.evaluate(({ net }) => net.fetch('canvas://c/none/1').then((r) => r.status)),
        answer: (n: number) => a.evaluate((_e, n) => (globalThis as unknown as { answer: (n: number) => void }).answer(n), n),
      }
    },
    async close() {
      server?.kill()
      await Promise.race([app?.close().catch(() => {}), new Promise((r) => setTimeout(r, 15_000))])
      rmSync(root, { recursive: true, force: true })
    },
  }
  await up(await freePort())
  await call('POST', '/api/onboarding/complete')
  await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), theme })
  await down()
  return c
}

const shot = (project: string, name = '') => join(shotsDir('fix-check-server-before-connecting'), `${project}${name}.png`)

// Another program (a web project) has the port when the app starts. The app asks it who it is, never sends it the key, names it to the owner, and connects once the real server is there.
test('a web project on the port is named and never given the key; Try again connects to the real server', async ({ theme, size }, info) => {
  const site = webProject(), pc = await computer(theme, size)
  try {
    const port = await site.open(0)
    const app = await pc.launch(port)
    await expect.poll(async () => (await app.asked()).length, { timeout: 20_000 }).toBe(1) // the app gives the port 4 s before it asks
    await fetch(`http://127.0.0.1:${port}/favicon.ico`) // as another copy of Tabs may
    const [q] = await app.asked()
    expect(q!.message).toBe('Tabs could not start its server')
    expect(q!.detail).toMatch(new RegExp(`^Another program( \\(\\S+, process ${process.pid}\\))? is using port ${port}, which Tabs needs\\. Close it, then try again\\.$`))
    expect(q!.buttons).toEqual(['Try again', 'Quit'])
    const page = await app.page()
    await page.screenshot({ path: shot(info.project.name, '-waiting') })
    expect([...new Set(site.got)]).toEqual(['GET /health?proof no key'])

    await site.close()
    await pc.up(port)
    await app.answer(0)
    await expect(shownChat(page).root).toBeVisible({ timeout: 20_000 })
    expect((await app.asked()).length).toBe(1)
    expect([...new Set(site.got)]).toEqual(['GET /health?proof no key'])
    await page.screenshot({ path: shot(info.project.name) })
  } finally {
    await pc.close()
    await site.close()
  }
})

// `localhost` is two addresses, and one port number can have a different program on each. Chromium tries ::1 first; the server is on 127.0.0.1.
test('a web project on the same port of ::1 gets nothing from the app', async ({ theme, size }, info) => {
  test.skip(info.project.name !== 'large-dark', 'nothing here depends on size or theme')
  const site = webProject(), pc = await computer(theme, size)
  try {
    const port = await freePort()
    test.skip(!(await site.open(port, '::1').catch(() => 0)), 'this machine cannot bind ::1')
    await pc.up(port)
    const app = await pc.launch(port)
    await expect(shownChat(await app.page()).root).toBeVisible({ timeout: 20_000 })
    expect(site.got).toEqual([])
    expect(await app.asked()).toEqual([])
  } finally {
    await pc.close()
    await site.close()
  }
})

// The server the app is connected to goes away, and a web project gets its port: the main process and the window both hold the key by then.
test('a web project that takes the port of a running app is named and never given the key; the app connects to the real server again', async ({ theme, size }, info) => {
  test.skip(info.project.name !== 'large-dark', 'nothing here depends on size or theme')
  test.setTimeout(120_000)
  const site = webProject(), pc = await computer(theme, size)
  try {
    const port = await freePort()
    await pc.up(port)
    const app = await pc.launch(port), page = await app.page()
    await expect(shownChat(page).root).toBeVisible({ timeout: 20_000 })

    await pc.down()
    await page.waitForTimeout(1000) // no program is quicker by hand. In the first few ms Chromium itself sends again what was under way, without asking the app
    await site.open(port)
    await expect.poll(async () => (await app.asked()).length, { timeout: 30_000 }).toBe(1)
    const [q] = await app.asked()
    expect(q!.message).toBe('Tabs lost its server')
    expect(q!.detail).toMatch(new RegExp(`is using port ${port}, which Tabs needs\\. Close it, then try again\\.$`))
    await page.reload() // a window that opens now gets no further either
    await expect(page.getByRole('heading', { name: 'reach the server' })).toBeVisible()
    await page.screenshot({ path: shot(info.project.name, '-lost') })
    await page.waitForTimeout(6000) // the window goes on trying to reconnect
    expect([...new Set(site.got)]).toEqual(['GET /health?proof no key'])

    await site.close()
    await pc.up(port)
    // The box is still open, so the app's event stream is not back, but the server is: the window works, and Stop all must too.
    await expect(shownChat(page).root).toBeVisible({ timeout: 30_000 })
    const halted = async () => ((await pc.call('GET', '/api/settings')) as { halted: boolean }).halted
    await page.evaluate(() => window.desktop.stopAll!())
    expect(await halted()).toBe(true)
    await page.evaluate(() => window.desktop.resume!())
    expect(await halted()).toBe(false)
    expect(await app.canvas()).toBe(404) // the server's own answer. 502: it was not asked
    await app.answer(0)
    const bots = (await pc.call('GET', '/api/agents')) as { id: string; isMain?: boolean }[]
    await pc.call('POST', '/api/sendPrompt', { agentId: (bots.find((b) => b.isMain) ?? bots[0]!).id, messageId: crypto.randomUUID(), text: 'back again' })
    await expect(shownChat(page).root.getByText('back again', { exact: true }).first()).toBeVisible({ timeout: 20_000 })
    expect((await app.asked()).length).toBe(1)
    expect([...new Set(site.got)]).toEqual(['GET /health?proof no key'])
  } finally {
    await pc.close()
    await site.close()
  }
})

// A home server on another computer, forwarded to this one at the address the app's own server would have.
test('a home server at the address of this computer\'s own server is connected to, by the window too', async ({ theme, size }, info) => {
  test.skip(info.project.name !== 'large-dark', 'nothing here depends on size or theme')
  const pc = await computer(theme, size)
  try {
    const port = await freePort()
    await pc.up(port)
    const app = await pc.launch(port, `http://127.0.0.1:${port}`), page = await app.page()
    await expect(shownChat(page).root).toBeVisible({ timeout: 20_000 })
    expect(await app.canvas()).toBe(404)
    expect(await app.asked()).toEqual([])
  } finally { await pc.close() }
})
