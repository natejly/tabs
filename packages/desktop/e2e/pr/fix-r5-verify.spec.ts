import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/r5-verify-fix-shots'
mkdirSync(SHOTS, { recursive: true })
const BOT = 'Bot 01'
type Env = { url: string; token: string }
async function api(env: Env, method: string, path: string, body?: unknown) {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const botId = async (env: Env) => ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === BOT)!.id

test('cheat sheet: Shift Tab is not claimed, the coding keys are listed', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: BOT, exact: true }).click()
  await page.locator('.rail').click({ position: { x: 10, y: 400 } }); await page.keyboard.press('?')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('Coding session')
  await expect(sheet).toContainText('Stop the current turn')
  await expect(sheet).toContainText('Open the terminal')
  await expect(sheet.getByText('Shift Tab only moves focus')).toBeVisible()
})

test('layout menu says the cycle key once and has no tooltip over it', async ({ page }, info) => {
  await page.locator('.rail').getByRole('button', { name: BOT, exact: true }).click()
  const btn = page.locator('button[aria-label^="Layout"]')
  await btn.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu.getByText('cycles layouts')).toHaveCount(1)
  await expect(menu.locator('.ui-kbd', { hasText: /⇧B|Shift\+B/ })).toHaveCount(0)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/e2e-${info.project.name}-layout-menu.png` })
})

test('Cmd/Ctrl+L focuses the message box even with the side panel open on a non-page tab', async ({ page, env }) => {
  const id = await botId(env)
  await api(env, 'POST', '/api/files', { agentId: id, name: 'note.md', text: '# hi' })
  await page.locator('.rail').getByRole('button', { name: BOT, exact: true }).click()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row', { hasText: BOT }).click()
  await page.getByRole('main', { name: 'Library' }).getByRole('button', { name: /note\.md/ }).first().focus()
  await page.keyboard.press('Enter')
  await page.locator('.rail').getByRole('button', { name: BOT, exact: true }).click()
  await page.locator('.rail').click({ position: { x: 10, y: 400 } })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+l' : 'Control+l')
  await expect(page.locator('textarea[aria-label="Message"]')).toBeFocused()
  await expect(page.getByPlaceholder('Search or type an address')).toHaveCount(0)
})

test('Library: J/K reach the files, and a folder that differs only by case is refused', async ({ page, env }, info) => {
  const id = await botId(env)
  for (const n of ['alpha.md', 'beta.md']) await api(env, 'POST', '/api/files', { agentId: id, name: n, text: 'x' })
  await api(env, 'POST', '/api/files/folder', { agentId: id, path: 'Projects' })
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row', { hasText: BOT }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row').first().focus()
  let hit = false
  for (let i = 0; i < 30 && !hit; i++) { await page.keyboard.press('j'); hit = await page.locator('.lib-card-main:focus').count().then((n) => n > 0) }
  expect(hit).toBe(true)

  const main = page.getByRole('main', { name: 'Library' })
  await main.getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('textbox', { name: 'New folder name' }).fill('projects')
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click()
  await expect(page.locator('#folder-err')).toContainText('Projects')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/e2e-${info.project.name}-folder-collision.png` })
})

test('Edit Bot: Save text is readable on the Bot colour, and the title uses the dialog scale', async ({ page }, info) => {
  await page.locator('.rail').getByRole('button', { name: BOT, exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Bot settings/ }).click()
  const save = page.locator('.ed-save')
  const [bg, fg] = await save.evaluate((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.color] })
  const lum = (c: string) => { const [r, g, b] = c.match(/\d+/g)!.slice(0, 3).map((v) => { const x = +v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
  const ratio = (lum(bg) > lum(fg) ? lum(bg) + 0.05 : lum(fg) + 0.05) / (lum(bg) > lum(fg) ? lum(fg) + 0.05 : lum(bg) + 0.05)
  expect(ratio).toBeGreaterThanOrEqual(4.5)
  expect(await page.locator('.ui-dialog-head h2').evaluate((e) => getComputedStyle(e).fontSize)).toBe('17px')
  await page.screenshot({ path: `${SHOTS}/e2e-${info.project.name}-bot-editor.png` })
})

test('Setup closes on Esc', async ({ page }) => {
  await page.keyboard.press('Meta+,')
  await page.getByRole('button', { name: 'Run setup again' }).click()
  const dlg = page.getByRole('dialog', { name: 'Setup' })
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
})
