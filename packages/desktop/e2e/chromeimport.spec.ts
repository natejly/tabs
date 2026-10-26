import { execFileSync } from 'node:child_process'
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { createChrome } from '../../daemon/src/chrome'
import { createExecutor } from '../../daemon/src/executor'
import { createTransport } from '../../daemon/src/transport'
import { expect, test } from './fixtures'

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
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true }).click()
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if ((await dev.getAttribute('aria-checked')) !== 'true') await dev.click()
  await page.locator(`.rail-bot[data-id="${botId}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
  await expect(page.getByRole('heading', { name: "Bot's computer" })).toBeVisible()
}
test.describe('Chrome import', () => {
  test('the Computer tab offers Import from Chrome; an empty list has no Re-import', async ({ page, env }, info) => {
    await openComputer(page, env.throwaway)
    await shot(page, info, '1-computer-tab')
    await expect(page.getByRole('button', { name: 'Import from Chrome…' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Re-import' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Chrome logins' })).toBeVisible()
  })

  test('an imported grant shows on the Computer tab; Revoke and Forget remove it (real box browser)', async ({ page, env }, info) => {
    test.skip(!DOCKER, 'needs Docker and the display image (BOATHOUSE_DOCKER_TESTS=1)')
    test.setTimeout(240_000)
    const chrome = fixtureChrome()
    const stop = await pair(env.url, env.token, chrome)
    const ok = (name: string) => page.getByRole('dialog').getByRole('button', { name }).click()
    try {
      const imported = await fetch(`${env.url}/api/chromeimport/import`, {
        method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ agentId: env.throwaway, sites: ['github.test', 'notion.test'] }),
      })
      expect(imported.ok, await imported.text()).toBe(true)
      await openComputer(page, env.throwaway)
      const grants = page.getByRole('list', { name: 'Imported logins' })
      await expect(grants).toContainText('github.test', { timeout: 20_000 })
      await expect(grants).toContainText('3 cookies')
      await expect(page.getByRole('button', { name: 'Re-import' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Chrome logins' }).getByText('These sites will treat the Bot as you.')).toBeVisible()
      await shot(page, info, '6-grants')
      await grants.locator('li', { hasText: 'notion.test' }).getByRole('button', { name: 'Revoke' }).click()
      await ok('Revoke')
      await expect(grants.locator('li')).toHaveCount(1)
      await page.getByRole('button', { name: 'Forget imported sessions' }).click()
      await ok('Forget')
      await expect(page.getByRole('list', { name: 'Imported logins' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Import from Chrome…' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Re-import' })).toHaveCount(0)
      await shot(page, info, '7-forgotten')
    } finally {
      stop()
      await fetch(`${env.url}/api/agents/${env.throwaway}/box/reset`, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } }).catch(() => {}) // removes the throwaway container and volume
      rmSync(chrome, { recursive: true, force: true })
    }
  })
})
