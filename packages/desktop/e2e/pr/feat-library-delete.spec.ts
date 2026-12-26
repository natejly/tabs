import { expect, test } from '../fixtures'
import { openLibraryTab } from '../library'

const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/details-after/library-delete'
const BOT = 'Bot 01'

async function api(env: { url: string; token: string }, method: string, path: string, body?: unknown) {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const botId = async (env: { url: string; token: string }) => ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === BOT)!.id
const toast = (page: import('@playwright/test').Page) => page.locator('[data-sileo-toast]').filter({ hasText: 'Moved to Trash' }).last()
const undo = (page: import('@playwright/test').Page) => page.locator('[data-sileo-button]', { hasText: 'Undo' }).last()
const lib = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Library files' })
const tile = (page: import('@playwright/test').Page, name: string) => lib(page).locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) })

// The Library tab (it replaced the Library page): the same delete, Undo and Trash flows.
test('a file moves to Trash from its menu with no confirm, and Undo brings it back', async ({ page }, info) => {
  await openLibraryTab(page, BOT)
  await expect(tile(page, 'extra-1.md')).toBeVisible()
  await tile(page, 'extra-1.md').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to Trash' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(toast(page)).toBeVisible()
  await expect(tile(page, 'extra-1.md')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}-${info.project.name}-toast.png` })
  await undo(page).click()
  await expect(tile(page, 'extra-1.md')).toBeVisible()
})

test('the ⋯ menu on a card has Move to Trash too', async ({ page }) => {
  await openLibraryTab(page, BOT)
  await tile(page, 'extra-2.md').hover()
  await tile(page, 'extra-2.md').getByRole('button', { name: /^More for / }).click()
  await expect(page.getByRole('menuitem', { name: 'Move to Trash' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Delete on a focused tile trashes it; Trash restores it, and Delete forever asks first', async ({ page }, info) => {
  await openLibraryTab(page, BOT)
  await tile(page, 'extra-3.md').locator('[data-lib-key]').focus()
  await page.keyboard.press('Delete')
  await expect(tile(page, 'extra-3.md')).toHaveCount(0)
  await lib(page).getByRole('button', { name: 'Trash', exact: true }).click()
  await expect(lib(page).getByText('extra-3.md')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}-${info.project.name}-trash.png` })
  await lib(page).getByRole('button', { name: 'Restore' }).first().click()
  await expect(lib(page).getByText('extra-3.md')).toHaveCount(0)
  // delete forever: the confirm names the file, Cancel keeps it
  await lib(page).getByRole('button', { name: 'Back to files', exact: true }).click()
  await tile(page, 'extra-4.md').locator('[data-lib-key]').focus()
  await page.keyboard.press('Backspace')
  await lib(page).getByRole('button', { name: 'Trash', exact: true }).click()
  await lib(page).getByRole('button', { name: 'Delete forever' }).first().click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText('cannot be undone')
  await page.screenshot({ path: `${SHOTS}-${info.project.name}-forever.png` })
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(lib(page).getByText('extra-4.md')).toBeVisible()
  await lib(page).getByRole('button', { name: 'Delete forever' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete forever' }).click()
  await expect(lib(page).getByText('The Trash is empty.')).toBeVisible()
})

test('a folder is deleted with its files (one confirm with the count), Undo restores them', async ({ page, env }, info) => {
  const id = await botId(env)
  for (const n of ['proj/a.md', 'proj/b.md', 'proj/deep/c.md']) await api(env, 'POST', '/api/files', { agentId: id, name: n, text: n })
  await openLibraryTab(page, BOT)
  const panel = lib(page)
  await panel.getByText('Folders', { exact: true }).click()
  const row = panel.locator('.ftree').getByRole('button', { name: /^proj/ }).first()
  await expect(row).toBeVisible()
  await row.focus()
  await page.keyboard.press('Delete')
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText("Move 'proj' and its 3 items to Trash?")
  await page.screenshot({ path: `${SHOTS}-${info.project.name}-folder-confirm.png` })
  await dlg.getByRole('button', { name: 'Move to Trash' }).click()
  await expect(toast(page)).toBeVisible()
  await expect(panel.locator('.ftree').getByRole('button', { name: /^proj/ })).toHaveCount(0)
  const trashed = async () => (await api(env, 'GET', `/api/files/trash?agentId=${id}`)).length
  await expect.poll(trashed).toBe(3)
  await undo(page).click()
  await expect(panel.locator('.ftree').getByRole('button', { name: /^proj/ }).first()).toBeVisible()
  await expect.poll(trashed, { message: 'Undo restored all three files, not just the first' }).toBe(0) // the restores run one by one: the folder shows again after the first
})

test('a folder\'s right-click menu trashes it; the Library tab has a Trash view', async ({ page, env }) => {
  const id = await botId(env)
  await api(env, 'POST', '/api/files', { agentId: id, name: 'docs/x.md', text: 'x' })
  await openLibraryTab(page, BOT)
  const panel = lib(page)
  await panel.getByText('Folders', { exact: true }).click()
  await panel.locator('.ftree').getByRole('button', { name: /^docs/ }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to Trash' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click()
  await expect(panel.locator('.ftree').getByRole('button', { name: /^docs/ })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Trash', exact: true }).click()
  await expect(panel.getByText('docs/x.md')).toBeVisible()
  await panel.getByRole('button', { name: 'Restore' }).first().click()
  await expect(panel.getByText('docs/x.md')).toHaveCount(0)
})
