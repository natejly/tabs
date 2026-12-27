import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

/** While a turn runs, ⌘/Ctrl+Enter holds the message for later; a second one on the empty box sends it now. */
const sendNow = async (msg: import('@playwright/test').Locator) => {
  await msg.press('ControlOrMeta+Enter')
  if (await msg.page().getByTestId('ct-send-now').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await msg.press('ControlOrMeta+Enter')
}

// Real server and routes, fake engine (BOATHOUSE_FAKE_PROVIDER). The fake answers a slash command that is the whole message with "Fake command ran: /name" and anything else with "Fake session got: <text>",
// so the transcript tells a command from chat. Idle: a command runs as a command. Turn running: it is queued as a command row, never filed into the turn, and runs when the turn ends. A path is chat.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-slash-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('coding tab: a slash command runs as a command (idle), queues as a command behind a running turn, and a path is chat', async ({ page, env }) => {
  test.setTimeout(180_000)
  const repo = mkRepo('slash-repo')
  const started = await call(env, 'POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'Look around', workspace: 'current' }) // the owner's own start: plain Claude Code, no Bot brief in front
  const id = started.id as string
  await showChat(page)
  await openSessionTab(page, id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  const take = tab.getByRole('button', { name: 'Take over' })
  if (await take.isVisible().catch(() => false)) await take.click()
  const msg = tab.getByLabel('Message to the session')
  await expect(msg).toBeEnabled()
  const log = tab.locator('.ct-scroll')
  const state = async () => (await call(env, 'GET', `/api/claude-code/sessions/${id}`)).state

  // The brief's turn stays open in the fake: a steer ends it. Then the session is idle.
  await msg.fill('hello there'); await sendNow(msg)
  await expect(log).toContainText('Fake session got: hello there', { timeout: 15_000 })
  await expect.poll(state, { timeout: 15_000 }).toBe('idle')

  // Idle: /compact is a command, shown as a command row, and the engine ran it (it was not answered as chat).
  await msg.fill('/compact'); await msg.press('Enter')
  await expect(log).toContainText('Fake command ran: /compact', { timeout: 15_000 })
  await expect(log).not.toContainText('Fake session got: /compact')
  await expect(log.locator('.ct-bubble.cmd', { hasText: '/compact' })).toHaveCount(1)

  // A path is chat, idle or not.
  await msg.fill('/home/x is the path'); await msg.press('Enter')
  await expect(log).toContainText('Fake session got: /home/x is the path', { timeout: 15_000 })
  await expect(log.locator('.ct-bubble.cmd', { hasText: '/home/x' })).toHaveCount(0)
  await expect.poll(state, { timeout: 15_000 }).toBe('idle')

  // A turn running (it waits on an approval): the command is queued as a command, nothing reaches the model, and it runs after the turn ends.
  await msg.fill('needs approval please'); await msg.press('Enter')
  await expect.poll(state, { timeout: 15_000 }).toBe('waiting')
  await msg.fill('/context'); await msg.press('Enter')
  const queued = log.locator('.ct-bubble.cmd.queued', { hasText: '/context' })
  await expect(queued).toHaveCount(1, { timeout: 10_000 })
  await page.waitForTimeout(500)
  await expect(log).not.toContainText('Fake command ran: /context')
  await expect(log).not.toContainText('Fake session got: /context')
  await tab.getByRole('button', { name: /^Approve|^Allow/ }).first().click({ timeout: 10_000 })
  await expect(log).toContainText('Fake tool allowed', { timeout: 15_000 })
  await expect(log).toContainText('Fake command ran: /context', { timeout: 15_000 })
  await expect(log).not.toContainText('Fake session got: /context')
  await expect(log.locator('.ct-bubble.cmd.queued')).toHaveCount(0)
})
