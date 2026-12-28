import type { Page, TestInfo } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// /api/apps/backup is stubbed: the real one writes to the backups folder in the home directory of whoever runs this.
const now = Date.now()
const LOCKED = 'The vault key could not be read from the Keychain, so this backup cannot open saved passwords, cards and keys on another computer. Unlock the Keychain, then back up again.'
const CLOSED = "The vault's saved passwords, cards and keys can't be opened in the restored folder: this backup does not hold their key. Restore a newer backup, or add them again there."
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: shotPath('backup-opens-vault', `${info.project.name}-${name}.png`) })

async function backups(page: Page, warnings?: string[]) {
  const restores: any[] = []
  await stubApi(page, /^\/api\/apps\/backup(\/|$)/, ({ method, path, body }) => {
    const p = path.slice('/api/apps/backup'.length)
    if (p === '/snapshots') return { json: [{ id: 'new', at: now - 60_000, repo: 'mine', current: true }, { id: 'old', at: now - 9e8, repo: 'other', current: false }] }
    if (p === '/restore' && method === 'POST') { restores.push(body); return { json: { dest: body.dest, files: 12, ...(warnings && { warnings }) } } }
    return { json: { keychain: true, config: { enabled: true, mode: 'passphrase', intervalHours: 24, keep: 14, targets: { local: { path: '/backups' } } }, volumes: [], cloudFolders: [], running: false, lastRuns: { local: { at: now - 60_000, status: 'ok', message: LOCKED } } } }
  })
  await page.reload() // the stub is in place from the next load
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'Backup & storage')
  const sec = page.locator('.settings-page').getByRole('region', { name: 'Backups' })
  await sec.scrollIntoViewIfNeeded()
  return { sec, restores }
}

async function restoreOld(sec: ReturnType<Page['locator']>) {
  const row = sec.getByRole('listitem').filter({ hasText: 'From another install' }).first()
  await row.getByRole('button', { name: 'Restore', exact: true }).click()
  await row.getByLabel('Restore into a new folder (absolute path)').fill('/tmp/restored')
  await row.getByLabel('Passphrase (optional)').fill('a passphrase for backups')
  await row.getByRole('button', { name: 'Restore here' }).click()
}

test('a restore whose vault will not open says so beside the result, and a run says what it could not read', async ({ page }, info) => {
  const { sec, restores } = await backups(page, [CLOSED])
  await expect(sec.getByText(LOCKED)).toBeVisible()
  await restoreOld(sec)
  const done = sec.getByRole('status').filter({ hasText: 'Restored to /tmp/restored.' }).first()
  await expect(done).toBeVisible()
  const warn = sec.locator('.banner.warn').filter({ hasText: CLOSED }).first()
  await expect(warn).toBeVisible()
  expect(restores).toEqual([{ target: 'local', snapshot: 'old', repo: 'other', dest: '/tmp/restored', passphrase: 'a passphrase for backups' }])
  await warn.scrollIntoViewIfNeeded()
  for (const b of [done, warn]) expect((await b.boundingBox())!.width, 'the whole text fits the section').toBeLessThanOrEqual((await sec.boundingBox())!.width)
  await shot(page, info, 'warning')
})

test('a restore that opens everything shows no warning, and neither does an older server', async ({ page }) => {
  const { sec } = await backups(page)
  await restoreOld(sec)
  await expect(sec.getByRole('status').filter({ hasText: 'Restored to /tmp/restored.' }).first()).toBeVisible()
  await expect(sec.locator('.banner.warn')).toHaveCount(0)
})

// The backup's line about Bots' logins sends the owner to Settings > Browser. A login the site signed out has no row there, so the button has to work for it.
test('Sign out everywhere works for a login that is not listed, and says whose it is', async ({ page }, info) => {
  let rows = [{ id: 'g1', agentId: 'a1', agentName: 'Ada', site: 'example.org', source: 'chrome', status: 'missing', importedAt: now, expiresAt: now + 9e8, cookieCount: 1 }]
  let asked = 0
  await stubApi(page, /^\/api\/(chromeimport\/grants\/all|boathouse-browser\/logins\/(copied|sign-out-all))$/, ({ path }) => {
    if (path.endsWith('/grants/all')) return { json: rows }
    if (path.endsWith('/copied')) return { json: { logins: [] } }
    asked++; rows = rows.map((r) => ({ ...r, status: 'revoking' })) // the Bot's browser is off: it goes at the next start
    return { json: { bots: 1, sites: 1 } }
  })
  await openSettingsPage(page, 'Browser')
  const sec = page.locator('[data-setting="general.browser-shared"]')
  const all = sec.getByRole('button', { name: 'Sign out everywhere' })
  const hint = sec.getByText('Not listed: other logins of Ada, such as ones that stopped working. Sign out everywhere removes them too.')
  await expect(hint).toBeVisible()
  await expect(sec.getByText('Nothing right now.')).toHaveCount(0)
  await hint.scrollIntoViewIfNeeded()
  expect((await hint.boundingBox())!.width, 'the whole text fits the section').toBeLessThanOrEqual((await sec.boundingBox())!.width)
  await shot(page, info, 'unlisted')
  await all.click()
  await expect(sec.getByText('Nothing right now.')).toBeVisible()
  await expect(all).toBeDisabled()
  expect(asked).toBe(1)
})
