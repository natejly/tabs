import { type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron, type Page } from '@playwright/test'
import { expect, shownChat, test } from '../fixtures'
import { isMainUrl } from '../mainWindow'
import { spawnServer } from '../serverProc'
import { shotsDir } from '../shots'

// server.db is damaged between two starts: the app opens on the older copy and says so in one card, until the owner confirms it. Its own data root and server.
test('an older database copy was restored: one card says from when, and Got it closes it for good', async ({ theme, size }, info) => {
  const here = dirname(fileURLToPath(import.meta.url))
  const root = mkdtempSync(join(tmpdir(), 'boathouse-e2e-damaged-'))
  const data = join(root, 'data'), file = join(data, 'server.db'); mkdirSync(data, { recursive: true })
  const port = await new Promise<number>((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
  const url = `http://localhost:${port}`
  const envs = { PORT: String(port), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: '', CLAUDE_KEY: '', OPENAI_API_KEY: '', FIREWORKS_API_KEY: '' }
  let server: ChildProcess | undefined
  const up = async () => {
    server = spawnServer(join(here, '../../../server'), envs)
    await expect.poll(() => fetch(`${url}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true)
  }
  const down = async () => { const s = server!; const gone = new Promise((r) => s.once('exit', r)); s.kill(); await gone }
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const { token } = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')) as { token: string }
    const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json()
  }
  const notices = async (): Promise<string[]> => {
    const main = (await call('GET', '/api/agents')).find((a: { isMain: boolean }) => a.isMain).id as string
    return (await call('GET', `/api/agents/${main}/transcript?limit=50`)).entries.filter((e: any) => e.body.data?.id === 'health:restored').map((e: any) => e.body.state)
  }
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined
  try {
    await up()
    await call('POST', '/api/onboarding/complete')
    await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), theme })
    await down()
    rmSync(join(data, 'backups'), { recursive: true, force: true }) // the copy of the very first start has setup unfinished; the next start takes a new one
    await up()
    await expect.poll(() => existsSync(join(data, 'backups')) && readdirSync(join(data, 'backups')).some((n) => /^server-auto-.*\.db$/.test(n)), { timeout: 30_000 }).toBe(true) // it is checked in a worker before it gets this name
    expect(await notices()).toEqual([])
    await down()
    for (const x of ['-wal', '-shm']) rmSync(file + x, { force: true })
    writeFileSync(file, Buffer.alloc(8192, 0xab))

    await up()
    app = await electron.launch({ args: [join(here, '../..'), `--user-data-dir=${join(root, 'user')}`], env: { ...process.env, ...envs, BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1' } })
    let page: Page | undefined
    await expect.poll(() => !!(page = app!.windows().find((p) => p.url() && p.url() !== 'about:blank' && isMainUrl(p.url()))), { timeout: 30_000 }).toBe(true)
    await app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(w!, h!) }, [size.width, size.height])
    const chat = shownChat(page!)
    const card = chat.in('.wg').filter({ hasText: 'Your database was damaged' })
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(card).toContainText(/Tabs restored the copy from \w{3} \d+, \d{4}, \d+:\d\d [AP]M\. Anything after that is missing\. The damaged file is kept at .*server\.db\.corrupt-/)
    expect(await notices()).toEqual(['active'])
    await page!.screenshot({ path: join(shotsDir('fix-damaged-database-start'), `${info.project.name}.png`) })

    await card.getByRole('button', { name: 'Got it' }).click()
    await expect.poll(notices).toEqual(['done'])
    await expect(chat.root.getByRole('button', { name: 'Got it' })).toHaveCount(0)
    await down()
    await up()
    expect(await notices()).toEqual(['done'])
  } finally {
    server?.kill()
    await Promise.race([app?.close().catch(() => {}), new Promise((r) => setTimeout(r, 15_000))])
    rmSync(root, { recursive: true, force: true })
  }
})
