import { deleteBotsItCreates, expect, test } from '../fixtures'
import { openLibraryTab } from '../library'

deleteBotsItCreates()

// The upload tray mounts through the plugin 'overlay' slot (plugins/library), not App.tsx.
test('a Library upload shows the tray from the overlay slot and finishes as Added', async ({ page, env }) => {
  const r = await fetch(env.url + '/api/agents', { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Tray Bot' }) })
  expect(r.ok).toBe(true)
  const grid = await openLibraryTab(page, 'Tray Bot')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('region', { name: 'Library files' }).getByRole('button', { name: 'Upload', exact: true }).click()
  await (await chooser).setFiles({ name: 'tray-note.txt', mimeType: 'text/plain', buffer: Buffer.from('hello tray\n') })
  const tray = page.getByRole('region', { name: 'Uploads' })
  await expect(tray).toBeVisible()
  await expect(tray).toContainText('tray-note')
  await expect(tray).toContainText('Added')
})
