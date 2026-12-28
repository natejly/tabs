import type { ElectronApplication, Page, TestInfo } from '@playwright/test'
import { _electron as electron } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, openBotChat, shownChat, stubApi, test } from '../fixtures'
import { isMainUrl } from '../mainWindow'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// The page, with /api/apps/backup stubbed: the real one writes to the backups folder in the home directory of whoever runs this. The whole switch, in the real app on a throwaway home folder, is at the end.
const now = Date.now()
const HOME = '/home/me/.boathouse', RESTORED = '/home/me/Tabs Restore 2026-12-20', DRIVE = `/media/me/Backup drive/${'a-long-folder-name/'.repeat(5)}Tabs Restore`
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: shotPath('use-this-backup', `${info.project.name}-${name}.png`) })
const section = (page: Page) => page.locator('.settings-page').getByRole('region', { name: 'Backups' })
type Folder = { root: string; fixed: boolean; next?: string; failed?: object; restart: 'app' | 'server'; others: object[] }

async function backups(page: Page, folder?: Folder, checked?: Promise<void>) {
  const calls: unknown[] = []
  let f = folder
  await stubApi(page, /^\/api\/apps\/backup(\/|$)/, async ({ method, path, body }) => {
    const p = path.slice('/api/apps/backup'.length)
    if (p === '/snapshots') return { json: [{ id: 'new', at: now - 60_000, repo: 'mine', current: true }] }
    if (p === '/restore') { f &&= { ...f, others: [{ root: body.dest, at: now, made: now - 60_000 }] }; return { json: { dest: body.dest, files: 12, warnings: [] } } }
    if (p === '/use') {
      calls.push(method === 'POST' ? body : method)
      if (method === 'POST') await checked
      f = { ...f!, next: method === 'POST' ? body.root : undefined, failed: undefined }
      return { json: f }
    }
    return { json: { keychain: true, config: { enabled: true, mode: 'passphrase', intervalHours: 24, keep: 14, targets: { local: { path: '/backups' } } }, volumes: [], cloudFolders: [], running: false, lastRuns: {}, folder: f } }
  })
  await page.reload() // the stub is in place from the next load
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'Backup & storage')
  const sec = section(page)
  await expect(sec.getByRole('listitem').first()).toBeVisible()
  return { sec, calls }
}
async function restore(sec: ReturnType<typeof section>, dest: string, passphrase?: string) {
  const row = sec.getByRole('listitem').first()
  await row.getByRole('button', { name: 'Restore', exact: true }).click()
  await row.getByLabel('Restore into a new folder (absolute path)').fill(dest)
  if (passphrase) await row.getByLabel('Passphrase (optional)').fill(passphrase)
  await row.getByRole('button', { name: 'Restore here' }).click()
}
const row = (sec: ReturnType<typeof section>, text: string) => sec.locator('.set-row').filter({ hasText: text })

test('after a restore the backup can be chosen; the question says what happens, and nothing is sent before the answer', async ({ page }, info) => {
  const { sec, calls } = await backups(page, { root: HOME, fixed: false, restart: 'server', others: [] })
  await expect(sec.getByText('Data folder', { exact: true })).toHaveCount(0)
  await restore(sec, RESTORED)
  await expect(sec.getByRole('status').filter({ hasText: `Restored to ${RESTORED}. Your current data is unchanged. To switch to the restored data, choose Use this backup below.` })).toBeVisible()
  await expect(row(sec, 'In use now')).toContainText(HOME)
  const r = row(sec, 'Backup from')
  await expect(r).toContainText(RESTORED)
  await r.getByRole('button', { name: 'Use this backup' }).click()
  const ask = page.getByRole('dialog').filter({ hasText: 'Use the backup from' })
  for (const line of ['Nothing changes until the Tabs server is restarted.', 'Anything newer is not in it.', `Your current data is not changed or deleted. It stays in ${HOME}`, 'have to be paired again. Any you removed stay removed.', 'may repeat something', 'Extra Claude Code and Codex accounts are not in a backup. Sign in to them again after the switch.', `Tabs keeps its data in ${RESTORED}`]) await expect(ask.getByText(line)).toBeVisible()
  await page.waitForTimeout(400) // the dialog's fade
  await shot(page, info, 'question')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect(calls).toEqual([])
  await r.getByRole('button', { name: 'Use this backup' }).click()
  await ask.getByRole('button', { name: 'Use at the next restart' }).click()
  const wait = row(sec, 'Waiting for a restart')
  await expect(wait).toContainText(`Restart the Tabs server to open ${RESTORED}, then quit Tabs and open it again.`)
  await expect(wait, 'the answer is where the button was, not off the screen').toBeInViewport()
  await expect(r).toHaveCount(0)
  await shot(page, info, 'waiting')
  await wait.getByRole('button', { name: 'Cancel' }).click()
  await expect(wait).toHaveCount(0)
  await expect(r.getByRole('button', { name: 'Use this backup' })).toBeVisible()
  expect(calls).toEqual([{ root: RESTORED }, 'DELETE'])
})

test('on a restored backup the page names the earlier data and the way back; a drive is mentioned, and a long path fits', async ({ page }, info) => {
  const { sec } = await backups(page, { root: RESTORED, fixed: false, restart: 'app', others: [{ root: HOME, used: true }, { root: DRIVE, at: now, made: now - 9e8, away: true }] })
  const earlier = row(sec, 'Your earlier data'), far = row(sec, 'Backup from')
  await expect(earlier).toContainText(HOME)
  await earlier.getByRole('button', { name: 'Go back to this data' }).click()
  const ask = page.getByRole('dialog').filter({ hasText: 'Go back to your earlier data?' })
  await expect(ask.getByText('Tabs restarts now, and work in progress stops.')).toBeVisible()
  await expect(ask.getByText('You get your data as it was when you left it. What was added since then is not in it.')).toBeVisible()
  await expect(ask.getByText(`It stays in ${RESTORED}`)).toBeVisible()
  await expect(ask.getByText('Extra Claude Code and Codex accounts'), 'data used before has its sign-ins').toHaveCount(0)
  await expect(ask.getByRole('button', { name: 'Restart and go back' })).toBeVisible()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await far.getByRole('button', { name: 'Use this backup' }).click()
  const other = page.getByRole('dialog').filter({ hasText: 'Use the backup from' })
  await expect(other.getByText('is on another drive. Connect it before you start Tabs, or Tabs opens your earlier data.')).toBeVisible()
  const [d, p] = [(await other.boundingBox())!, (await other.getByText('is on another drive').boundingBox())!]
  expect(p.x + p.width, 'a long path wraps in the question').toBeLessThanOrEqual(d.x + d.width)
  await page.waitForTimeout(400)
  await shot(page, info, 'drive')
  await other.getByRole('button', { name: 'Cancel' }).click()
  await far.scrollIntoViewIfNeeded()
  const [s, b] = [(await sec.boundingBox())!, (await far.getByRole('button').boundingBox())!]
  expect(b.x + b.width, 'the button stays in the section').toBeLessThanOrEqual(s.x + s.width + 1)
  await shot(page, info, 'on-a-backup')
})

test('a check of the data that takes minutes is waited for, and the page says so', async ({ page }, info) => {
  let done!: () => void
  const { sec, calls } = await backups(page, { root: HOME, fixed: false, restart: 'server', others: [{ root: RESTORED, at: now, made: now - 60_000 }] }, new Promise((r) => { done = r }))
  // The app's long waits pass 100 times as fast: 30 s, where it gave up before, is 0.3 s here. The switch it gave up on still happened at the next start.
  await page.evaluate(() => { const real = window.setTimeout.bind(window); window.setTimeout = ((f: TimerHandler, ms = 0, ...a: unknown[]) => real(f, ms >= 30_000 ? ms / 100 : ms, ...a)) as typeof window.setTimeout })
  const r = row(sec, 'Backup from'), says = sec.getByRole('status').filter({ hasText: 'Checking that data first. This can take a few minutes.' })
  await r.getByRole('button', { name: 'Use this backup' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Use at the next restart' }).click()
  await expect(says).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(says).toBeVisible()
  await expect(sec.locator('.banner.error')).toHaveCount(0)
  await says.scrollIntoViewIfNeeded()
  await shot(page, info, 'checking')
  done()
  await expect(row(sec, 'Waiting for a restart')).toContainText(RESTORED)
  await expect(says).toHaveCount(0)
  expect(calls).toEqual([{ root: RESTORED }])
})

test('a switch that did not work says which folder, why, and what is open instead', async ({ page }, info) => {
  const { sec, calls } = await backups(page, { root: HOME, fixed: false, restart: 'app', failed: { root: RESTORED, why: 'its database is damaged and there is no usable copy to restore.', at: now }, others: [] })
  const warn = sec.locator('.banner.warn').filter({ hasText: `Tabs could not open ${RESTORED}: its database is damaged and there is no usable copy to restore. It opened ${HOME} instead, which is unchanged.` })
  await expect(warn).toBeVisible()
  await warn.scrollIntoViewIfNeeded()
  await shot(page, info, 'failed')
  await warn.getByRole('button', { name: 'Dismiss' }).click()
  await expect(warn).toHaveCount(0)
  expect(calls).toEqual(['DELETE'])
})

test('a folder set with TABS_DATA_ROOT offers no switch and says what to do', async ({ page }) => {
  const { sec } = await backups(page, { root: '/srv/tabs', fixed: true, restart: 'server', others: [] })
  await restore(sec, RESTORED)
  await expect(sec.getByRole('status').filter({ hasText: 'To use it, set TABS_DATA_ROOT to that folder and restart Tabs.' })).toBeVisible()
  await expect(row(sec, 'Backup from')).toContainText(RESTORED)
  await expect(sec.getByRole('button', { name: 'Use this backup' })).toHaveCount(0)
})

test('a page opened from another computer shows no data folder and says where to switch', async ({ page }) => {
  const { sec } = await backups(page) // the server sends no folders to anyone but the owner at its own computer
  await restore(sec, RESTORED)
  await expect(sec.getByRole('status').filter({ hasText: 'To use it, open this page on' })).toBeVisible()
  await expect(sec.getByText('Data folder', { exact: true })).toHaveCount(0)
})

test('in the real app: restore, Use this backup, the app starts again on it, and back', async ({}, info) => {
  test.skip(info.project.name !== 'large-dark', 'it owns its app and server: the size and theme matrix adds nothing')
  test.skip(process.platform === 'darwin', 'the backup key would go to the login keychain')
  test.setTimeout(180_000)
  const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '../..')
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tabs-use-backup-')))
  const port = await new Promise<number>((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
  const own = join(dir, '.boathouse'), dest = join(dir, 'restored'), again = join(dir, 'relaunch.json')
  const env = { ...process.env, PORT: String(port), TABS_DATA_ROOT: own, HOME: dir, TABS_FAKE_PROVIDER: '1', TABS_NO_DAEMON: '1', TABS_E2E: '1', TABS_E2E_SPAWN_SERVER: '1' } as Record<string, string>
  let app: ElectronApplication | undefined
  const open = async () => {
    app = await electron.launch({ args: [desktopDir, `--user-data-dir=${join(dir, 'user')}`], env })
    await expect.poll(() => app!.windows().some((w) => w.url().startsWith('file:') && isMainUrl(w.url())), { timeout: 30_000 }).toBe(true)
    const page = app.windows().find((w) => isMainUrl(w.url()))!
    const conn = await page.evaluate(() => window.desktop.getServerConnection())
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(conn.url + path, { method, headers: { authorization: `Bearer ${conn.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      expect(r.ok, `${method} ${path}: ${r.status}`).toBe(true)
      return r.json() as Promise<any>
    }
    // The restart itself is started here, by the test: the one the app starts would belong to nobody.
    await app.evaluate(({ app: a }, file) => { a.relaunch = (o) => process.getBuiltinModule('node:fs').writeFileSync(file, JSON.stringify(o?.args ?? [])) }, again)
    return { page, call }
  }
  const said = async (call: (m: string, p: string) => Promise<any>, bot: string) => ((await call('GET', `/api/agents/${bot}/transcript?limit=200`)).entries as { body: { kind: string; text: string } }[]).filter((e) => e.body.kind === 'user_message').map((e) => e.body.text)
  // What the owner sees: the chat is drawn from the app's own copy first, and the server's page is merged into it.
  const seen = async (page: Page, has: string[], not: string[]) => {
    await page.locator('.rail').waitFor() // a key pressed in a window that has just opened reaches nobody
    await openBotChat(page, 'Keeper')
    const chat = shownChat(page).transcript
    for (const text of has) await expect(chat.getByText(text, { exact: true })).toBeVisible()
    for (const text of not) await expect(chat.getByText(text, { exact: true })).toHaveCount(0)
  }
  const copy = (page: Page) => page.evaluate(() => localStorage.getItem('boathouse.chatCache'))
  const lock = (root: string) => existsSync(join(root, 'server.lock.json'))
  const profiles = (page: Page) => page.evaluate(async () => (await window.desktop.webProfiles!.list()).list.map((p) => p.name))
  const cookies = (id: string) => app!.evaluate(async ({ session }, p) => (await session.fromPartition(p).cookies.get({})).map((c) => `${c.name}=${c.value}`), `persist:boathouse-web-p-${id}`)
  try {
    const a = await open()
    await a.call('POST', '/api/onboarding/complete')
    const bot = (await a.call('POST', '/api/agents', { name: 'Keeper' })).id as string
    const tell = async (text: string, { call } = a) => {
      await call('POST', '/api/sendPrompt', { agentId: bot, messageId: text, text })
      await expect.poll(() => said(call, bot)).toContain(text)
      await expect.poll(async () => (await call('GET', '/api/agents')).find((x: { id: string }) => x.id === bot).status).toBe('idle')
    }
    await tell('before the backup')
    await a.call('PUT', '/api/apps/backup', { enabled: true, mode: 'passphrase', intervalHours: 24, keep: 14, targets: {}, passphrase: 'a long passphrase' })
    expect((await a.call('POST', '/api/apps/backup/run', {})).lastRuns.local.status).toBe('ok')
    await tell('after the backup')
    // A browser profile the backup does not know, signed in to a site: its cookies are in the app's own folder, which both data share.
    const work = await a.page.evaluate(async () => { const r = await window.desktop.webProfiles!.add('Work'); return r.ok ? r.id! : '' })
    await app!.evaluate(async ({ session }, p) => {
      const { cookies: jar } = session.fromPartition(p)
      await jar.set({ url: 'https://example.com', name: 'login', value: 'signed-in', expirationDate: Date.now() / 1000 + 86_400 })
      await jar.flushStore()
    }, `persist:boathouse-web-p-${work}`)
    expect(await cookies(work)).toEqual(['login=signed-in'])
    await a.page.reload()
    await a.page.locator('.rail').waitFor()
    await seen(a.page, ['before the backup', 'after the backup'], [])
    await expect.poll(() => copy(a.page)).toContain('after the backup')
    const stale = (await copy(a.page))!
    await openSettingsPage(a.page, 'Backup & storage')
    await restore(section(a.page), dest, 'a long passphrase')
    await row(section(a.page), 'Backup from').getByRole('button', { name: 'Use this backup' }).click()
    const closed = app!.waitForEvent('close')
    await a.page.getByRole('dialog').getByRole('button', { name: 'Restart and use it' }).click()
    await closed
    expect(existsSync(again), 'the app asked to be started again').toBe(true)
    expect(lock(own), 'its server was gone first').toBe(false)

    const b = await open()
    expect(await said(b.call, bot)).toEqual(['before the backup'])
    expect([lock(dest), lock(own)]).toEqual([true, false])
    expect(await profiles(b.page)).toEqual([])
    expect(await copy(b.page) ?? '', 'the app left its copy of the chats behind').not.toContain('after the backup')
    await seen(b.page, ['before the backup'], ['after the backup'])
    // The copy is still there when the server was switched on its own (a service, `tabs serve`), or the app was not started again from that page.
    await b.page.evaluate((s) => { localStorage.setItem('boathouse.chatCache', s); location.reload() }, stale)
    await b.page.locator('.rail').waitFor()
    await seen(b.page, ['before the backup'], ['after the backup'])
    await tell('on the backup', b)
    await seen(b.page, ['before the backup', 'on the backup'], ['after the backup'])
    await openSettingsPage(b.page, 'Backup & storage')
    await expect(row(section(b.page), 'In use now')).toContainText(dest)
    const earlier = row(section(b.page), 'Your earlier data')
    await expect(earlier).toContainText(own)
    await earlier.getByRole('button', { name: 'Go back to this data' }).click()
    const closed2 = app!.waitForEvent('close')
    await b.page.getByRole('dialog').getByRole('button', { name: 'Restart and go back' }).click()
    await closed2

    const c = await open()
    expect(await said(c.call, bot)).toEqual(['before the backup', 'after the backup'])
    await seen(c.page, ['before the backup', 'after the backup'], ['on the backup'])
    expect(JSON.parse(readFileSync(join(dir, '.boathouse-folder.json'), 'utf8'))).toEqual({ before: [dest] })
    expect(await profiles(c.page)).toEqual(['Work'])
    expect(await cookies(work), 'still signed in').toEqual(['login=signed-in'])
    await openSettingsPage(c.page, 'Browser')
    await expect(c.page.getByTestId(`profile-${work}`), 'the page asked while the server was still starting on the backup').toBeVisible()
  } finally {
    await app?.close().catch(() => {})
    for (const r of [own, dest]) await expect.poll(() => lock(r), { timeout: 15_000 }).toBe(false).catch(() => {})
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})
