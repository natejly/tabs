import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainUrl } from '../mainWindow'
import { spawnServer } from '../serverProc'

// The real app starting its own server on a throwaway data folder (BOATHOUSE_E2E_SPAWN_SERVER, spawnGuard.ts), where another server may already be. Unit-level cases: src/test/server-folder.test.ts.
const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '../..')
const freePort = (): Promise<number> => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

test.describe.configure({ mode: 'serial' })
test.beforeEach(({}, info) => test.skip(info.project.name !== 'large-dark', 'it owns its app and server: the size and theme matrix adds nothing'))

let dir = ''
let env: Record<string, string> = {}
let app: ElectronApplication | undefined
const read = (f: string): string => { try { return readFileSync(join(dir, 'data', f), 'utf8') } catch { return '' } }
const holder = (): number => (JSON.parse(read('server.lock.json') || '{}') as { pid?: number }).pid ?? 0
const own = (): number => Number(read('server.pid')) // the server the app started

/** Opens the app and waits until its window is connected to a server. */
async function open(): Promise<void> {
  app = await electron.launch({ args: [desktopDir, `--user-data-dir=${join(dir, 'user')}`], env: { ...process.env, ...env, BOATHOUSE_E2E: '1', BOATHOUSE_E2E_SPAWN_SERVER: '1' } as Record<string, string> })
  await expect.poll(() => app!.windows().some((w) => w.url().startsWith('file:') && isMainUrl(w.url())), { timeout: 30_000 }).toBe(true)
  const page = app.windows().find((w) => isMainUrl(w.url()))!
  const url = await page.evaluate(() => (window as unknown as { desktop: { getServerConnection(): Promise<{ url: string }> } }).desktop.getServerConnection().then((c) => c.url))
  expect(new URL(url).port).toBe(env.PORT)
}

test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tabs-folder-'))
  env = { PORT: String(await freePort()), BOATHOUSE_DATA_ROOT: join(dir, 'data'), HOME: dir, BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_NO_DAEMON: '1' }
})
test.afterEach(async () => {
  const mine = own()
  await app?.close().catch(() => {})
  app = undefined
  if (mine && alive(mine)) process.kill(mine, 'SIGKILL')
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

test('opened while another server starts on its folder, the app uses that one and leaves it running', async () => {
  const other = spawnServer(join(desktopDir, '../server'), env)
  try {
    await expect.poll(holder, { timeout: 20_000 }).toBe(other.pid)
    await open()
    expect(holder()).toBe(other.pid)
    expect(existsSync(join(dir, 'data/server.pid'))).toBe(false)
    await app!.close()
    app = undefined
    expect(alive(other.pid!)).toBe(true)
  } finally { other.kill('SIGKILL') }
})

test('opened again right after a quit, and after a crash that left its files behind', async () => {
  await open()
  const first = own()
  expect(holder()).toBe(first)
  await app!.close()
  await open() // the last server may still be closing
  expect(own()).not.toBe(first)
  expect(holder()).toBe(own())

  const second = own()
  app!.process().kill('SIGKILL')
  process.kill(second, 'SIGKILL')
  await expect.poll(() => alive(second)).toBe(false)
  expect(holder()).toBe(second) // left behind, naming a process that is gone
  await open()
  expect(holder()).toBe(own())
  expect(own()).not.toBe(second)
})
