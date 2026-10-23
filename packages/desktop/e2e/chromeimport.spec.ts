import { execFileSync } from 'node:child_process'
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { createChrome } from '../../daemon/src/chrome'
import { createExecutor } from '../../daemon/src/executor'
import { createTransport } from '../../daemon/src/transport'
import { expect, inside, boxOf, test, viewport } from './fixtures'

// A fixture Chrome profile (never the owner's real one) read by the REAL daemon code with a fake Keychain, paired to the throwaway server.
// The final import needs Docker and the display image: BOATHOUSE_DOCKER_TESTS=1 BOATHOUSE_BOX_IMAGE=boathouse-box-display:2
const DOCKER = !!process.env.BOATHOUSE_DOCKER_TESTS
const KEY = pbkdf2Sync('fixture-keychain-password', 'saltysalt', 1003, 16, 'sha1')
const WIN = 11_644_473_600
const enc = (plain: string, host: string) => {
  const c = createCipheriv('aes-128-cbc', KEY, Buffer.alloc(16, 0x20))
  return Buffer.concat([Buffer.from('v10'), c.update(Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from(plain)])), c.final()]).toString('hex')
}

function fixtureChrome(): string {
  const root = mkdtempSync(join(tmpdir(), 'gb-e2e-chrome-'))
  mkdirSync(join(root, 'Default', 'Network'), { recursive: true })
  mkdirSync(join(root, 'Profile 1', 'Network'), { recursive: true })
  writeFileSync(join(root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person 1' }, 'Profile 1': { name: 'Work' } } } }))
  const now = Math.floor(Date.now() / 1000)
  const row = (host: string, name: string, used: number) => `INSERT INTO cookies VALUES('${host}','${name}','',X'${enc(`value-${name}`, host)}','/',${(now + 86_400 + WIN) * 1e6},1,1,1,${(now - used + WIN) * 1e6});`
  const sql = (rows: string[]) => ['CREATE TABLE meta(key TEXT, value TEXT);', "INSERT INTO meta VALUES('version','24');",
    'CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, last_access_utc INTEGER);', ...rows].join('\n')
  execFileSync('/usr/bin/sqlite3', [join(root, 'Default', 'Network', 'Cookies')], { input: sql([
    row('.github.test', 'session', 3600), row('api.github.test', 'token', 3600), row('github.test', 'theme', 3600),
    row('.notion.test', 'auth', 2 * 86_400), row('.mailbox.test', 'sid', 600), row('.newsfeed.test', 'seen', 9 * 86_400), row('.calendar.test', 'sid', 5 * 86_400),
  ]) })
  execFileSync('/usr/bin/sqlite3', [join(root, 'Profile 1', 'Network', 'Cookies')], { input: sql([row('.worksso.test', 'sso', 60)]) })
  return root
}

/** Pairs a daemon that runs the real chrome.ts over the fixture profile. */
async function pair(url: string, token: string, chromeRoot: string): Promise<() => void> {
  const machineId = 'e2e-mac'
  const r = await fetch(`${url}/api/uc/credential`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ machineId, label: 'Fixture Mac' }) })
  const { credential } = (await r.json()) as { credential: string }
  const ac = new AbortController()
  const t = createTransport({
    serverUrl: url, credential, machineId, signal: ac.signal, safetyPollMs: 500,
    hello: () => ({ label: 'Fixture Mac', localRoot: tmpdir(), supervised: false, localToolPermission: 'never', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, chrome: true }, platform: 'darwin' }),
  })
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'never', localRoot: tmpdir() }) as never, send: t.send, chrome: createChrome({ root: chromeRoot, keychain: async () => 'fixture-keychain-password' }) })
  void t.run(ex.handle)
  const end = Date.now() + 15_000
  while (Date.now() < end) {
    const ms = (await (await fetch(`${url}/api/machines`, { headers: { authorization: `Bearer ${token}` } })).json()) as { online?: boolean }[]
    if (ms.some((m) => m.online)) break
    await new Promise((r) => setTimeout(r, 200))
  }
  return () => ac.abort()
}

const shot = async (page: Page, info: TestInfo, name: string) => {
  const dir = process.env.CHROMEIMPORT_SHOTS
  if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${name}-${info.project.name}.png`) }) }
}
async function openComputer(page: Page, botId: string) {
  await page.locator(`.rail-bot[data-id="${botId}"]`).click()
  await page.getByRole('button', { name: 'Chat menu' }).click()
  await page.getByRole('menuitem', { name: 'Details' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
  await expect(page.getByRole('button', { name: 'Import from Chrome…' })).toBeEnabled({ timeout: 20_000 })
}
async function choose(page: Page, query: string, site: string) {
  const input = page.locator('#chrome-site')
  await input.click()
  await input.fill(query)
  await page.getByRole('option', { name: new RegExp(`^${site}`) }).first().click()
}

test.describe('Chrome import', () => {
  test('pick a profile and sites, see exactly what will be copied and the macOS explainer, then cancel (nothing is copied)', async ({ page, env }, info) => {
    const chrome = fixtureChrome()
    const stop = await pair(env.url, env.token, chrome)
    try {
      await openComputer(page, env.throwaway)
      await shot(page, info, '1-computer-tab')
      await page.getByRole('button', { name: 'Import from Chrome…' }).click()
      const modal = page.getByRole('dialog', { name: 'Import from Chrome' })
      await expect(modal.getByText('These sites will treat the Bot as you.')).toBeVisible()
      await expect(modal.getByRole('button', { name: 'Review' })).toBeDisabled()
      await expect(modal.getByText('5 sites found')).toBeVisible({ timeout: 15_000 })

      // a profile is chosen explicitly; switching it lists that profile's sites
      await modal.locator('#chrome-profile').click()
      await expect(page.getByRole('option', { name: 'Work (Profile 1)' })).toBeVisible()
      await page.getByRole('option', { name: 'Work (Profile 1)' }).click()
      await expect(modal.getByText('1 site found')).toBeVisible() // Work profile
      await modal.locator('#chrome-profile').click()
      await page.getByRole('option', { name: 'Person 1 (Default)' }).click()
      await expect(modal.getByText('5 sites found')).toBeVisible()

      // searchable select: only matching sites are offered
      await modal.locator('#chrome-site').click()
      await modal.locator('#chrome-site').fill('news')
      await expect(page.getByRole('option')).toHaveCount(1)
      await shot(page, info, '2-picker-search')
      await page.getByRole('option', { name: /^newsfeed\.test/ }).click()
      await choose(page, 'git', 'github.test')
      await expect(modal.getByRole('button', { name: 'Remove github.test' })).toBeVisible()
      await shot(page, info, '3-picker-chosen')

      await modal.getByRole('button', { name: 'Review' }).click()
      const list = modal.getByRole('list', { name: 'What will be copied' })
      await expect(list).toContainText('github.test')
      await expect(list).toContainText('3 cookies')
      await expect(list).toContainText('newsfeed.test')
      await expect(list).not.toContainText('notion.test')
      await expect(modal.getByText(/Chrome Safe Storage/)).toBeVisible()
      await expect(modal.getByText(/no passwords, history, autofill/)).toBeVisible()
      await expect(modal.getByText('Tweaker mode also lists the cookie hosts here.')).toBeVisible()
      await expect(modal.getByRole('button', { name: 'Import 2 sites' })).toBeEnabled()
      await shot(page, info, '4-review-explainer')
      for (const el of [modal, modal.getByRole('button', { name: 'Import 2 sites' })]) expect(inside(await boxOf(el), await viewport(page))).toBe(true)
      await modal.getByRole('button', { name: 'Back' }).click()
      await modal.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('list', { name: 'Imported logins' })).toHaveCount(0)
    } finally { stop(); rmSync(chrome, { recursive: true, force: true }) }
  })

  test('import into the Bot browser, see the grant, re-import, and Forget imported sessions (real box browser)', async ({ page, env }, info) => {
    test.skip(!DOCKER, 'needs Docker and the display image (BOATHOUSE_DOCKER_TESTS=1)')
    test.setTimeout(240_000)
    const chrome = fixtureChrome()
    const stop = await pair(env.url, env.token, chrome)
    page.on('dialog', (d) => void d.accept())
    try {
      await openComputer(page, env.throwaway)
      await page.getByRole('button', { name: 'Import from Chrome…' }).click()
      const modal = page.getByRole('dialog', { name: 'Import from Chrome' })
      await expect(modal.getByText('5 sites found')).toBeVisible({ timeout: 15_000 })
      await choose(page, 'git', 'github.test')
      await choose(page, 'notion', 'notion.test')
      await modal.getByRole('button', { name: 'Review' }).click()
      await modal.getByRole('button', { name: 'Import 2 sites' }).click()
      await expect(modal.getByText("Imported into Throwaway's browser.")).toBeVisible({ timeout: 150_000 })
      await expect(modal.getByText('github.test: 3 cookies copied')).toBeVisible()
      await expect(modal.getByText('notion.test: 1 cookie copied')).toBeVisible()
      await shot(page, info, '5-imported')
      await modal.getByRole('button', { name: 'Done' }).click()

      const grants = page.getByRole('list', { name: 'Imported logins' })
      await expect(grants).toContainText('github.test')
      await expect(grants).toContainText('3 cookies')
      await expect(page.getByRole('region', { name: 'Chrome logins' }).getByText('These sites will treat the Bot as you.')).toBeVisible()
      await shot(page, info, '6-grants')

      // re-import one site: replaced, still one row for it
      await grants.locator('li', { hasText: 'notion.test' }).getByRole('button', { name: 'Re-import' }).click()
      await expect(page.getByRole('dialog').getByText('notion.test')).toBeVisible()
      await page.getByRole('dialog').getByRole('button', { name: 'Review' }).click()
      await expect(page.getByRole('dialog').getByText('Imported · replaced')).toBeVisible()
      await page.getByRole('dialog').getByRole('button', { name: 'Import 1 site' }).click()
      await expect(page.getByRole('dialog').getByText('notion.test: 1 cookie copied')).toBeVisible({ timeout: 60_000 })
      await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
      await expect(grants.locator('li')).toHaveCount(2)

      await grants.locator('li', { hasText: 'notion.test' }).getByRole('button', { name: 'Revoke' }).click()
      await expect(grants.locator('li')).toHaveCount(1)
      await page.getByRole('button', { name: 'Forget imported sessions' }).click()
      await expect(page.getByRole('list', { name: 'Imported logins' })).toHaveCount(0)
      await expect(page.getByText('Let the Bot use your Chrome logins on sites you choose.')).toBeVisible()
      await shot(page, info, '7-forgotten')
    } finally {
      stop()
      await fetch(`${env.url}/api/agents/${env.throwaway}/box/reset`, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } }).catch(() => {}) // removes the throwaway container and volume
      rmSync(chrome, { recursive: true, force: true })
    }
  })
})
