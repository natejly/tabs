import type { Page, TestInfo } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// /api/apps/backup is stubbed: the real one writes to the backups folder in the home directory of whoever runs this.
const now = Date.now()
const DAMAGED = 'The database may be damaged, so nothing was backed up. Earlier backups are kept.'
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: shotPath('backups-page-honest', `${info.project.name}-${name}.png`) })

/** Settings > Backup & storage > Backups with this last run; `next`: what Back up now ends with. */
async function backups(page: Page, lastRuns: object, next: object = lastRuns) {
  await stubApi(page, /^\/api\/apps\/backup(\/|$)/, ({ path }) => {
    const p = path.slice('/api/apps/backup'.length)
    if (p === '/snapshots') return { json: [] }
    if (p === '/run') return { json: { ok: true, lastRuns: next } }
    return { json: { keychain: true, config: { enabled: true, mode: 'passphrase', intervalHours: 24, keep: 14, targets: { local: { path: '/backups' }, external: { volume: '/Volumes/Ext' } } }, volumes: [{ name: 'Ext', path: '/Volumes/Ext' }], cloudFolders: [], running: false, lastRuns } }
  })
  await page.reload() // the stub is in place from the next load
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'Backup & storage')
  const sec = page.locator('.settings-page').getByRole('region', { name: 'Backups' })
  await expect(sec.getByText('Last run')).toBeVisible()
  await sec.getByText('Last run').scrollIntoViewIfNeeded()
  return sec
}

test('files left out are named under the run with the reason; a long list starts closed and says how many more', async ({ page }, info) => {
  const long = `bots/research/files/${'a-very-long-folder-name/'.repeat(8)}movie.mp4`
  const many = Array.from({ length: 20 }, (_, i) => ({ path: `files/clip-${i + 1}.mov`, why: 'large' }))
  const sec = await backups(page, {
    local: { at: now - 60_000, status: 'ok', skipped: 3, left: [{ path: long, why: 'large' }, { path: 'files/notes.txt', why: 'read' }, { path: 'files/private/', why: 'read' }] },
    external: { at: now - 60_000, status: 'ok', skipped: 23, left: many },
  })
  await expect(sec.getByText('3 files left out', { exact: true })).toBeVisible()
  const row = sec.getByRole('listitem').filter({ hasText: 'movie.mp4' })
  await expect(row).toHaveText(`${long} over 2 GB`)
  await expect(sec.getByRole('listitem').filter({ hasText: 'files/notes.txt' })).toHaveText('files/notes.txt could not be read')
  await expect(sec.getByRole('listitem').filter({ hasText: 'files/private/' })).toBeVisible()
  await expect(sec.locator('.badge.warn', { hasText: 'ok' })).toHaveCount(2)
  await expect(sec.locator('.badge.ok')).toHaveCount(0)
  await expect(sec.getByText('files/clip-1.mov')).toBeHidden()
  const [r, s] = [(await row.boundingBox())!, (await sec.boundingBox())!]
  expect(r.x + r.width, 'a long name wraps inside the section').toBeLessThanOrEqual(s.x + s.width + 1)
  await shot(page, info, 'left-out')
  await sec.getByText('23 files left out').click()
  await expect(sec.getByText('files/clip-20.mov')).toBeVisible()
  await expect(sec.getByText('and 3 more')).toBeVisible()
})

test('a run that saved everything, or one an older server recorded, shows nothing extra', async ({ page }) => {
  const sec = await backups(page, { local: { at: now - 60_000, status: 'ok' }, external: { at: now - 60_000, status: 'ok', skipped: 2 } })
  await expect(sec.locator('.badge.ok')).toHaveCount(2)
  await expect(sec.getByText('left out')).toHaveCount(0)
  await sec.getByRole('button', { name: 'Back up now' }).click()
  await expect(sec.getByRole('status').filter({ hasText: 'Backup finished.' })).toBeVisible()
})

test('an ok run with something to say is marked as a warning, with the files it left out below when there are any', async ({ page }, info) => {
  const message = 'The vault key could not be read from the Keychain, so this backup cannot open saved passwords, cards and keys on another computer. Unlock the Keychain, then back up again.'
  const sec = await backups(page, { local: { at: now - 60_000, status: 'ok', message }, external: { at: now - 60_000, status: 'ok', message, skipped: 1, left: [{ path: 'files/movie.mp4', why: 'large' }] } })
  await expect(sec.locator('.badge.warn', { hasText: 'ok' })).toHaveCount(2)
  await expect(sec.locator('.badge.ok')).toHaveCount(0)
  await expect(sec.getByText(message)).toHaveCount(2)
  await expect(sec.getByText('1 file left out', { exact: true })).toBeVisible()
  await expect(sec.getByRole('listitem').filter({ hasText: 'movie.mp4' })).toHaveText('files/movie.mp4 over 2 GB')
  await shot(page, info, 'message-and-left-out')
})

test('Back up now with a damaged database says so instead of "Backup finished."', async ({ page }, info) => {
  const failed = { at: now, status: 'error', message: DAMAGED }
  const sec = await backups(page, { local: { at: now - 60_000, status: 'ok' } }, { local: failed, external: failed })
  await sec.getByRole('button', { name: 'Back up now' }).click()
  await expect(sec.getByRole('alert')).toHaveText(DAMAGED)
  await expect(sec.locator('.badge.bad', { hasText: 'error' })).toHaveCount(2)
  await expect(sec.getByText('Backup finished.')).toHaveCount(0)
  await shot(page, info, 'damaged')
})
