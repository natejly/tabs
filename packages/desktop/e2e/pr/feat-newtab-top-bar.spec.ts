import zlib from 'node:zlib'
import type { Page } from '@playwright/test'
import { expect, test, type Env } from '../fixtures'
import { openNewTab, setLayout } from '../stage'
import { shotPath } from '../shot'

// The New tab searches from the bar at the top; the page under it is the Bot's face, its own coding sessions with status dots, and big Library previews.
const ntp = (page: Page) => page.getByTestId('newtab')
const box = (page: Page) => ntp(page).getByRole('combobox')

/** A plain PNG of one colour, big enough to show as a preview. */
const png = (r: number, g: number, b: number, w = 480, h = 300): Buffer => {
  const chunk = (type: string, data: Buffer) => { const t = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(8); n.writeUInt32BE(data.length, 0); n.writeUInt32BE(zlib.crc32(t), 4); return Buffer.concat([n.subarray(0, 4), t, n.subarray(4)]) }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8)
  const line = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, (_, i) => Buffer.from([r, g, (b + i / 4) & 255])))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => line)))), chunk('IEND', Buffer.alloc(0))])
}

async function setup(page: Page, env: Env & { url: string; token: string }) {
  const h = { authorization: `Bearer ${env.token}` }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; isMain?: boolean }[]
  const main = bots.find((b) => b.isMain)!.id, other = bots.find((b) => !b.isMain)!.id
  const file = async (agentId: string, name: string, bytes: Buffer) => { const f = new FormData(); f.set('agentId', agentId); f.set('file', new File([new Uint8Array(bytes)], name)); expect((await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: h, body: f })).ok).toBe(true) }
  await file(main, 'Harbor plan.png', png(60, 110, 150)); await file(main, 'Boat colors.png', png(170, 90, 70)); await file(main, 'Menu.md', Buffer.from('# Menu\n\nSoup, bread, salad'))
  await file(other, 'Someone elses.png', png(20, 160, 90))
  const now = Date.now()
  const s = (id: string, o: object) => ({ agentId: main, repoId: 'r', prompt: 'p', createdAt: now - 9e6, engine: 'claude-code', turns: 1, files: [], id, title: id, state: 'ready', live: false, startedAt: now - 6e5, ...o })
  await page.route(/\/sessions(\?.*)?$/, (r) => r.fulfill({ json: [
    s('Quiet one', { startedAt: now - 8e6 }), s('Fix the login form', { state: 'running', live: true, step: 'Editing files' }), s('Write the docs', { unreadAt: now - 1e5, endedAt: now - 1e5 }),
    s('Upgrade the database', { state: 'waiting', live: true, waiting: { toolName: 'Bash', at: now } }), s('Broken build', { state: 'failed', error: 'x' }),
    s('On the studio', { agentId: 'a-bot-over-there', machineId: 'm-studio', machineLabel: 'studio', peer: { id: 'p', label: 'studio', online: true } }), s('Not this Bot', { agentId: other }),
  ] }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${main}"]`).click()
  await openNewTab(page)
  return { main, other }
}

test('the search box is the bar at the top; the page has the Bot, its sessions with dots, and big Library previews', async ({ page, env, theme, size }) => {
  const { other } = await setup(page, env as Env & { url: string; token: string })
  await expect(page.locator('.wtb [data-testid="omnibox"]:visible')).toHaveCount(1) // one box, in the toolbar
  await expect(box(page)).toBeFocused()
  await expect(ntp(page).locator('.ntp [data-testid="omnibox"]')).toHaveCount(0)
  await expect(ntp(page).locator('[data-id="shortcuts"], [data-testid="bookmarks-bar"]')).toHaveCount(0)
  await expect(ntp(page).locator('.ntp-face')).toBeVisible()

  const rows = ntp(page).locator('.ntp-session')
  await expect(rows).toHaveCount(6) // another Bot's is not here; one that runs under another computer's Bot is
  await expect(rows.locator('.ntp-text .truncate:first-child')).toHaveText(['Upgrade the database', 'Broken build', 'Write the docs', 'Fix the login form', 'On the studio', 'Quiet one'])
  expect(await rows.locator('.ntp-dot').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.tone))).toEqual(['warn', 'bad', 'ok', 'run', 'idle', 'idle'])
  await expect(rows.nth(4)).toContainText('studio')
  const head = ntp(page).locator('.ntp-sec[data-id="coding"] .ntp-head')
  await expect(head.getByRole('button')).toHaveText(['Terminal', 'Show all'])

  const lib = ntp(page).getByTestId('ntp-library-item')
  await expect(lib.first()).toContainText('Menu') // the server is shared with other specs, so only the newest are ours to count
  await expect(lib.nth(1)).toContainText('Boat colors'); await expect(lib.nth(2)).toContainText('Harbor plan')
  await expect(ntp(page).getByText('Someone elses')).toHaveCount(0)
  const wide = (await lib.first().locator('.file-thumb').boundingBox())!
  expect(wide.width).toBeGreaterThan(size.width > 1000 ? 150 : 110)
  await page.waitForTimeout(600)
  await page.screenshot({ path: shotPath('feat-newtab-top-bar', `${size.width}-split-${theme}.png`) })
  if (size.width > 1000) { await setLayout(page, 'full'); await page.waitForTimeout(500); await page.screenshot({ path: shotPath('feat-newtab-top-bar', `${size.width}-full-${theme}.png`) }) }

  // Typing reaches what the page leaves out.
  await box(page).fill('not this')
  await expect(ntp(page).locator('.ab-drop').getByRole('option', { name: /Not this Bot/ })).toBeVisible()
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath('feat-newtab-top-bar', `${size.width}-typed-${theme}.png`) })
  await box(page).fill('')

  await page.locator(`.rail-bot[data-id="${other}"]`).click()
  await page.keyboard.press('ControlOrMeta+t')
  await expect(ntp(page).locator('.ntp-session:visible')).toHaveCount(1)
  await expect(ntp(page).getByTestId('ntp-library-item').filter({ visible: true }).first()).toContainText('Someone elses')
  await expect(ntp(page).getByTestId('ntp-library-item').filter({ visible: true, hasText: /Harbor plan|Boat colors/ })).toHaveCount(0)
})

test('Terminal in the heading opens a terminal here', async ({ page, env }) => {
  await setup(page, env as Env & { url: string; token: string })
  await ntp(page).getByTestId('ntp-terminal').click()
  await expect(page.locator('.stage-item[data-kind="terminal"]')).toBeVisible()
  await expect(ntp(page)).toHaveCount(0)
})

test('Bot messages stop a fifth short of the right edge, and text fades out under the top', async ({ page, env, theme, size }) => {
  const auth = { authorization: `Bearer ${(env as { token: string }).token}`, 'content-type': 'application/json' }, url = (env as { url: string }).url
  const main = (await (await fetch(`${url}/api/agents`, { headers: auth })).json() as { id: string; isMain?: boolean }[]).find((b) => b.isMain)!.id
  await page.locator(`.rail-bot[data-id="${main}"]`).click()
  for (let i = 0; i < 10; i++) await fetch(`${url}/api/sendPrompt`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: main, messageId: crypto.randomUUID(), text: `Message ${i + 1}: a line that is long enough to wrap in the chat column, so the reply that repeats it back is as wide as a reply gets, and then a little longer still to be sure of it.` }) })
  await expect(page.getByText('Message 10:', { exact: false }).first()).toBeVisible({ timeout: 60_000 })
  await setLayout(page, 'hidden')
  await expect.poll(() => page.locator('.cs-chat .bub-agent .assistant:visible').count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3)
  const m = await page.locator('.cs-chat .transcript-col:visible').evaluate((col) => {
    const c = col.getBoundingClientRect(), b = [...col.querySelectorAll<HTMLElement>('.bub-agent .assistant')].map((e) => e.getBoundingClientRect())
    return { left: c.left, width: c.width, right: Math.max(...b.map((r) => r.right)), lefts: b.map((r) => r.left) }
  })
  expect(m.right).toBeLessThanOrEqual(m.left + m.width * 0.8 + 1)
  expect(m.right).toBeGreaterThan(m.left + m.width * 0.6) // it is the cap, not a short reply
  await page.locator('.cs-chat .transcript:visible').evaluate((e) => { e.scrollTop = e.scrollHeight / 2 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath('feat-newtab-top-bar', `${size.width}-chat-${theme}.png`) })
})
