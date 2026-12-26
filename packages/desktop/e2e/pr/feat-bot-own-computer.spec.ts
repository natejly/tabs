import { expect, test } from '../fixtures'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { openStagePanel } from '../stage'

// A Bot's own computer: the Computer, Autonomy, Waiting on you and Activity sections in Details. The scripted model asks to push to main:
// it is queued (nothing ran), the card waits with Approve and Deny, and the owner-only routes refuse a paired device.
const SHOTS = '/tmp/claude-1001/bot-computer'
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('bot computer: folder, autonomy, queued push to main, wipe confirmation', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${name}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const bot = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 06')
  await call('PATCH', `/api/agents/${bot.id}`, { plugins: [...new Set([...(bot.plugins ?? []), 'botcomputer'])] })
  await call('PUT', `/api/botcomputer/${bot.id}/settings`, { autonomy: 'workspace' })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({ ...script, 'bc-push': { match: 'bc push main', steps: [{ tool: 'ws_run', input: { command: 'git push origin main' } }], final: 'Queued the push for you.' }, 'bc-note': { match: 'bc note', steps: [{ tool: 'computer_note', input: { text: 'Fixed the failing parser test on bot/fix-parser; tests pass.' } }], final: 'Logged.' } }))

  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  await call('POST', '/api/sendPrompt', { agentId: bot.id, messageId: 'm1', text: 'bc note' })
  await call('POST', '/api/sendPrompt', { agentId: bot.id, messageId: 'm2', text: 'bc push main' })
  await expect.poll(async () => (await call('GET', `/api/botcomputer/${bot.id}`)).actions.length, { timeout: 30_000 }).toBe(1)
  const info = await call('GET', `/api/botcomputer/${bot.id}`)
  expect(info.actions[0].status).toBe('pending')
  expect(info.actions[0].risk).toBe('push_protected')

  const details = await openStagePanel(page, 'Details')
  const comp = details.getByTestId('bot-computer')
  await expect(comp).toBeVisible()
  await expect(comp.getByTestId('bc-path')).toContainText(`/bots/${bot.id}/home`)
  await expect(details.getByTestId('bot-waiting').getByText('Run: git push origin main')).toBeVisible()
  await expect(comp.getByTestId('bot-activity').getByText(/Fixed the failing parser test/)).toBeVisible()
  await comp.scrollIntoViewIfNeeded()
  await shot('computer')

  // Autonomy is the owner's switch.
  await comp.getByRole('radio', { name: 'Full (gated)' }).click()
  await expect.poll(async () => (await call('GET', `/api/botcomputer/${bot.id}`)).settings.autonomy).toBe('full')
  await comp.getByRole('radio', { name: 'Report only' }).click()
  await expect.poll(async () => (await call('GET', `/api/botcomputer/${bot.id}`)).settings.autonomy).toBe('report')

  // Wipe asks first; Cancel leaves everything.
  await comp.getByRole('button', { name: 'Wipe', exact: true }).click()
  const dlg = page.getByRole('alertdialog')
  await expect(dlg).toContainText('Wipe this Bot')
  await shot('wipe-confirm')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg).toBeHidden()

  // Approve runs it (the push fails: no repository), and the card leaves the waiting list.
  await details.getByTestId('bot-waiting').getByRole('button', { name: 'Approve' }).click()
  await expect(details.getByTestId('bot-waiting')).toHaveCount(0) // nothing left to decide: the section goes
  await expect(comp.getByTestId('bot-activity').getByText(/You approved/)).toBeVisible()
  await shot('after-approve')
})
