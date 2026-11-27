import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, deleteBotsItCreates } from '../fixtures'

// One "about this Bot" place (Details: status, then settings), one Library (the tab), and old threads that look like old chats.
const here = dirname(fileURLToPath(import.meta.url))
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/details-after'
deleteBotsItCreates()

test('Details shows status and settings; pill and every Library entry land on the tabs', async ({ page, env }, info) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json() as Promise<any>
  }
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  const bot = await call('POST', '/api/agents', { name: 'Solo' })
  await call('GET', `/api/agents/${bot.id}/threads`)
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Solo', exact: true }).click()
  await expect(page.locator('.cs-chat')).toBeVisible()
  const live = page.locator('.stage-item:not(.kept)')

  // The pill name opens Details: the status summary first, the Bot's settings under it.
  await page.getByTestId('chat-identity').first().click()
  const details = live.getByRole('region', { name: 'Details', exact: true })
  await expect(details).toBeVisible()
  await expect(details.getByText('This thread')).toBeVisible()
  const settings = details.getByTestId('bot-settings')
  await expect(settings).toBeVisible()
  await expect(settings.getByLabel('Name')).toHaveValue('Solo')
  await expect(settings.getByRole('tab', { name: 'Proactivity' })).toBeVisible()
  await shot('details-top')

  // Pill menu "Bot settings": no dialog; Details opens (once) scrolled to the settings, on the chosen section.
  await page.getByTestId('chat-menu-chevron').first().click()
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.bs-tab[data-kind="pane"]', { hasText: 'Details' })).toHaveCount(1)
  await expect(settings).toBeInViewport()
  await settings.getByLabel('Name').fill('Solo Two')
  await settings.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => ((await call('GET', '/api/agents')) as any[]).find((a) => a.id === bot.id).name).toBe('Solo Two')
  await expect(settings).toBeVisible() // saving keeps the page
  await shot('details-settings')

  // The sidebar Library entry, ⌘⇧E (the New tab's "Show library" already did) all open the Library tab; no separate page.
  const libTab = page.locator('.bs-tab[data-kind="pane"]', { hasText: 'Library' })
  const closeLib = async () => { await libTab.getByRole('button', { name: /Close tab/ }).click(); await expect(libTab).toHaveCount(0) }
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(libTab).toHaveCount(1)
  await expect(libTab).toHaveClass(/\bon\b/)
  await expect(page.locator('.cs-chat')).toBeVisible() // still the chat view, not a page
  await closeLib()
  await page.keyboard.press('ControlOrMeta+Shift+e')
  await expect(libTab).toHaveCount(1)
  await expect(page.getByRole('main', { name: 'Library' })).toHaveCount(0)
  await shot('library-tab')

  // An old thread (data from before one-chat-per-Bot): Past threads is listed, its tab has the chat icon and says it is read only.
  const Database = createRequire(join(here, '../../../server/package.json'))('better-sqlite3')
  const db = new Database(join(env.root, 'data', 'server.db'))
  const now = Date.now()
  db.prepare('INSERT INTO bot_threads(id, agent_id, data) VALUES(?,?,?)').run('old-thread-1', bot.id, JSON.stringify({ id: 'old-thread-1', agentId: bot.id, title: 'Planning the offsite', createdAt: now - 9e6, lastActivityAt: now - 8e6, lastMessage: 'Book the venue' }))
  db.close()
  await page.reload()
  await expect(page.locator('.cs-chat')).toBeVisible()
  await page.getByTestId('chat-menu-chevron').first().click()
  await page.getByRole('menuitem', { name: /Past threads/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Planning the offsite/ }).click()
  const old = page.locator('.bs-tab[data-kind="history"]')
  await expect(old).toHaveCount(1)
  await expect(old.locator('.bs-ico svg')).toHaveCount(1)
  const glyph = (l: ReturnType<typeof page.locator>) => l.locator('.bs-ico svg').first().innerHTML()
  await page.keyboard.press('ControlOrMeta+t') // a New tab wears the globe
  const globe = page.locator('.bs-tab[data-kind="newtab"]')
  await expect(globe).toHaveCount(1)
  expect(await glyph(old)).not.toBe(await glyph(globe))
  await old.getByRole('tab').click()
  await expect(page.locator('.stage-item[data-kind="history"]:not(.kept)').getByTestId('old-thread-banner')).toHaveText('Old thread · read only')
  await shot('old-thread')
})
