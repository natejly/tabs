import { rmSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings > Safety > Secrets > Import logins…: a password manager's CSV, previewed by site and account, then saved to the vault. Every login here is made up.
const PW = 'fake-Pass,"9f8e7d"'
const HEAD = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n'
const CSV = `${HEAD}Work,,login,GitHub,,,0,https://github.com/login,sam@example.com,"${PW.replaceAll('"', '""')}",
,,login,Forum,"two
lines",,0,"https://forum.example,https://m.forum.example",sam,forum-Pw9x-11,
,,login,Forum again,,,0,https://forum.example,sam,forum-Pw9x-11,
,,login,Old game,,,0,https://game.example,sam,let me in,
,,login,Mail,,,0,https://mail.example,sam.work@example.com,work-Pw9x-11,
,,login,Mail,,,0,https://mail.example,sam.home@example.com,home-Pw9x-11,
,,login,Shop,,,0,https://shop.example,sam,shop-Pw9x-old,
,,login,Shop new,,,0,https://shop.example,sam,shop-Pw9x-new,
,,note,My note,note-canary-77,,0,,,,
`

test('import logins: refused file, preview without passwords, save, and nothing twice', async ({ env, page }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: '400 \\(Bad Request\\)' }) // the file that is not an export is refused
  const h = { authorization: `Bearer ${env.token}` }
  const saved = async () => (await (await fetch(`${env.url}/api/vault`, { headers: h })).json()) as { id: string; name: string; sites: string[] }[]
  for (const s of await saved()) await fetch(`${env.url}/api/vault/${s.id}`, { method: 'DELETE', headers: h })
  const file = info.outputPath('logins.csv')
  writeFileSync(file, CSV)

  await openSettingsPage(page, 'safety')
  await page.getByRole('button', { name: 'Import logins…' }).click()
  const sheet = page.getByRole('dialog', { name: 'Import logins' })
  await expect(sheet).toContainText('delete it when you are done')
  await page.screenshot({ path: shotPath('vault-csv-import', '1-choose.png'), animations: 'disabled' })

  await sheet.getByTestId('vault-csv').setInputFiles({ name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') })
  await expect(sheet.getByRole('alert')).toContainText('does not look like a password export')

  await sheet.getByTestId('vault-csv').setInputFiles(file)
  await expect(sheet.getByRole('status')).toContainText('7 new logins in logins.csv')
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  await expect(sheet).toContainText('1 left out: already saved, or in the file twice.')
  await expect(sheet).toContainText('1 left out: no website or password')
  const list = sheet.getByRole('group', { name: 'Logins to import' })
  await expect(list.getByRole('checkbox', { name: /github\.com/ })).toBeChecked()
  await expect(list.getByRole('checkbox', { name: /^forum\.example, m\.forum\.example/ })).toBeChecked() // every site it could be typed into
  await expect(list.getByRole('checkbox', { name: /game\.example.*could hide ordinary text/ })).not.toBeChecked()
  const shop = list.getByRole('checkbox', { name: /shop\.example.*more than one password/ })
  await expect(shop).toHaveCount(2)
  for (const b of await shop.all()) await expect(b).not.toBeChecked()
  // Two accounts on one site are told apart by their usernames.
  const home = list.getByRole('checkbox', { name: /mail\.example sam\.home@example\.com/ })
  await home.click()
  await expect(list.getByRole('checkbox', { name: /mail\.example sam\.work@example\.com/ })).toBeChecked()
  await expect(sheet.getByRole('button', { name: 'Import 3 logins' })).toBeEnabled()
  await home.click()
  for (const v of [PW, 'forum-Pw9x-11', 'let me in', 'work-Pw9x-11', 'shop-Pw9x', 'note-canary-77']) expect((await sheet.textContent())!.includes(v), v).toBe(false)
  await page.screenshot({ path: shotPath('vault-csv-import', '2-preview.png'), animations: 'disabled' })

  await sheet.getByRole('button', { name: 'Import 4 logins' }).click()
  await expect(sheet).toContainText('4 logins saved.')
  await expect(sheet).toContainText('Some are for the same site')
  await expect(sheet).toContainText('Now delete logins.csv')
  await page.screenshot({ path: shotPath('vault-csv-import', '3-done.png'), animations: 'disabled' })
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.locator('.vault-row')).toHaveCount(4)
  await expect(page.locator('.vault-row').filter({ hasText: 'mail.example' })).toContainText(['s•••k@example.com', 's•••e@example.com'])
  await expect(page.locator('.vault-row').filter({ hasText: 'forum' })).toContainText('m.forum.example')
  await page.locator('.vault-row').first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: shotPath('vault-csv-import', '4-secrets.png'), animations: 'disabled' })
  expect((await saved()).map((s) => s.name).sort()).toEqual(['forum', 'github', 'mail', 'mail-2'])

  // Replacing the password alone says what else goes.
  await page.locator('.vault-row').filter({ hasText: 'm.forum.example' }).getByRole('button', { name: 'Edit' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit forum' })
  await edit.getByRole('button', { name: 'Replace' }).click()
  await edit.getByLabel('Password').fill('forum-Pw9x-22')
  await expect(edit.getByRole('status')).toContainText('Left blank, so removed: Username.')
  await page.screenshot({ path: shotPath('vault-csv-import', '6-replace.png'), animations: 'disabled' })
  await edit.getByLabel('Username').fill('sam')
  await expect(edit.getByText('Left blank, so removed')).toHaveCount(0)
  await edit.getByRole('button', { name: 'Cancel' }).click()

  // A file with nothing new still has to be deleted.
  await page.getByRole('button', { name: 'Import logins…' }).click()
  await sheet.getByTestId('vault-csv').setInputFiles({ name: 'old.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV.split('\n').slice(0, 2).join('\n')) })
  await expect(sheet.getByText('Nothing new in old.csv')).toBeVisible()
  await expect(sheet.getByText('Now delete old.csv')).toBeVisible()
  await page.screenshot({ path: shotPath('vault-csv-import', '7-nothing-new.png'), animations: 'disabled' })
  await sheet.getByRole('button', { name: 'Cancel' }).click()

  // The same file again: only what was left out before is new.
  await page.getByRole('button', { name: 'Import logins…' }).click()
  await sheet.getByTestId('vault-csv').setInputFiles(file)
  await expect(sheet.getByRole('status')).toContainText('3 new logins in logins.csv')
  await expect(sheet.getByRole('button', { name: 'Import 0 logins' })).toBeDisabled()
  await sheet.getByRole('checkbox', { name: /game\.example/ }).click()
  // The file goes away before Import: said plainly, not as a lost connection.
  rmSync(file)
  await sheet.getByRole('button', { name: 'Import 1 login' }).click()
  await expect(sheet.getByRole('alert')).toContainText('was changed or moved')
  expect(await saved()).toHaveLength(4)

  // More than fits: nothing is ticked until the owner picks.
  const many = Buffer.from(`url,username,password\n${Array.from({ length: 230 }, (_, i) => `https://site${i}.example,sam,longpass-${i}`).join('\n')}`)
  await sheet.getByTestId('vault-csv').setInputFiles({ name: 'many.csv', mimeType: 'text/csv', buffer: many })
  await expect(sheet).toContainText('Secrets has room for 196 more')
  await expect(sheet.getByRole('button', { name: 'Import 0 logins' })).toBeDisabled()
  await sheet.getByRole('searchbox', { name: 'Search logins' }).fill('site22')
  await sheet.getByRole('checkbox', { name: 'Select all' }).click()
  await expect(sheet.getByRole('button', { name: 'Import 11 logins' })).toBeEnabled()
  await page.screenshot({ path: shotPath('vault-csv-import', '5-many.png'), animations: 'disabled' })
  await sheet.getByRole('button', { name: 'Import 11 logins' }).click()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.vault-row')).toHaveCount(15)
  await page.getByRole('searchbox', { name: 'Search secrets' }).fill('forum')
  await expect(page.locator('.vault-row')).toHaveCount(1)
  for (const s of await saved()) await fetch(`${env.url}/api/vault/${s.id}`, { method: 'DELETE', headers: h })
})
