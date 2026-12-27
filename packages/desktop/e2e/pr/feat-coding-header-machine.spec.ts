import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, showChat } from '../stage'

// A coding session's header: no "+" (the empty panel's launcher still opens every surface), and the computer it runs on, left of the terminal button.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const mkRepo = () => { const d = join(mkdtempSync(join(tmpdir(), 'cc-hm-')), 'hm'); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }

test('the header shows the computer and no "+"; the launcher still opens surfaces', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const r = await fetch(`${env.url}/api/claude-code/sessions`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ path: mkRepo(), engine: 'claude-code', prompt: 'Header', title: 'Header', workspace: 'current' }) })
  expect(r.ok).toBe(true)
  const id = (await r.json() as { id: string }).id
  await showChat(page)
  await openSessionTab(page, id)
  const pane = page.locator(`.stage-item[data-tab="code:${id}"]:not(.kept)`)
  const box = pane.getByLabel('Message to the session')
  await expect(box).toBeEnabled({ timeout: 30_000 })

  const host = pane.getByTestId('ct-host')
  await expect(host).toBeVisible()
  if (process.platform !== 'darwin') await expect(host).toHaveText(hostname()) // the Mac shows its ComputerName instead
  const [h, term] = await Promise.all([host.boundingBox(), pane.getByTestId('ct-dock-toggle').boundingBox()])
  expect(h!.x + h!.width).toBeLessThanOrEqual(term!.x)
  await expect(pane.getByTestId('ct-plus')).toHaveCount(0)
  await pane.getByTestId('ct-details-toggle').click()
  await expect(pane.getByTestId('ct-plus')).toHaveCount(0)
  await page.screenshot({ path: shotPath('coding-header-machine', `header-${info.project.name}.png`) })
  await pane.getByTestId('ct-details-toggle').click()

  await box.focus() // on a small window the main chat lies over the session
  await page.keyboard.press(`${MOD}+Alt+Backslash`)
  await expect(page.getByTestId('ct-launcher')).toBeFocused()
  await page.keyboard.press('f')
  await expect(page.getByTestId('code-view-files')).toBeVisible({ timeout: 15_000 })
})
