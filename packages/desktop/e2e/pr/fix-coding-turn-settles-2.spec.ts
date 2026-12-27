import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab } from '../stage'

// Real server, fake engine. The fake holds the BRIEF's turn open by design (the Stop square after "Fake session: nothing ran." is the fake, not a stuck turn);
// every later message is one complete turn, and the composer must go back to Send on its own, with no Stop press.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-settle-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a finished turn settles to Send with no Stop press (the fake brief turn is open by design)', async ({ page, env }) => {
  test.setTimeout(120_000)
  const sid = (await call(env, 'POST', '/api/claude-code/sessions', { engine: 'claude-code', path: mkRepo('settle-repo'), workspace: 'current', prompt: 'start' })).id
  await openSessionTab(page, sid)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const take = tab.getByRole('button', { name: 'Take over' })
  if (await take.isVisible().catch(() => false)) await take.click()
  const msg = tab.getByLabel('Message to the session')
  await expect(msg).toBeEnabled()
  await msg.fill('hello'); await msg.press('Enter')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session got: hello', { timeout: 20_000 })
  await expect(tab.getByTestId('ct-stop')).toHaveCount(0, { timeout: 20_000 })
  await expect(tab.locator('.ct-send')).toBeVisible()
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${sid}`)).state).toBe('idle')
  await page.screenshot({ path: '/tmp/shots-turn/settled.png' })
})
