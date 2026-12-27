import { readFileSync, writeFileSync } from 'node:fs'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { openStagePanel } from '../stage'

// A Bot computer starts only when the owner says so: a tool that wants one gets a card with the button, and the Computer panel has it too.
let before = ''
test.beforeEach(({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), off: { match: 'vmgate look', tool: 'box_list_directory', input: { path: '.' } } }, null, 2))
})
test.afterEach(({ env }) => writeFileSync(env.fakeScript, before))

test('a Bot that wants its computer shows one card with the Start button', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 409' })
  await openBotChat(page, 'Bot 12')
  const box = page.getByRole('textbox', { name: 'Message' }), chat = page.locator(SHOWN_CHAT)
  const starts: string[] = []
  page.on('request', (r) => { if (r.method() === 'POST' && /box\/start|display\/wake|setup\/box|widgets\/.+\/action/.test(r.url())) starts.push(r.url()) })
  await box.fill('vmgate look'); await box.press('Enter')
  const button = chat.getByRole('button', { name: 'Start the computer' })
  await expect(button).toBeVisible({ timeout: 30_000 })
  await expect(chat.getByText(/using up to 2 GB of memory/)).toBeVisible()
  await box.fill('vmgate look again'); await box.press('Enter')
  await expect(chat.locator('.bubble, p').filter({ hasText: 'vmgate look again' }).first()).toBeVisible()
  await expect(button).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('card.png') })
  await page.evaluate(() => { // the fixture reports a running box by default; here it is off
    const real = window.fetch.bind(window)
    window.fetch = (i: RequestInfo | URL, o?: RequestInit) => (!o?.method || o.method === 'GET') && /\/api\/agents\/[^/]+\/box$/.test(String(i instanceof Request ? i.url : i)) ? Promise.resolve(new Response(JSON.stringify({ state: 'stopped', provider: 'docker', label: 'box' }), { headers: { 'content-type': 'application/json' } })) : real(i, o)
  })
  const panel = await openStagePanel(page, 'Computer')
  await expect(panel.getByRole('button', { name: 'Start the computer' }).first()).toBeVisible()
  await expect(panel.getByText(/Nothing starts it but you/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('panel.png') })
  expect(starts).toEqual([])
})
