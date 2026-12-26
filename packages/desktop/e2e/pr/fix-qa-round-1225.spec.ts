import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { gotoUrl, openNewTab, openSessionTab, setLayout, showChat } from '../stage'

// What a QA pass over the 2026-12-25 round found, one test per part of the app.
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204); return void res.end() }
    res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${req.url}</title><h1>${req.url}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.closeAllConnections(); srv.close() })

type Env = { url: string; token: string }
const session = async (env: Env) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-round-'))
  fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1\n')
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['add', '.'], ['commit', '-qm', 'init']]) execFileSync('git', a, { cwd: dir })
  const r = await fetch(`${env.url}/api/claude-code/sessions`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ path: dir, engine: 'claude-code', prompt: 'first task', workspace: 'current', mode: 'ask' }) })
  expect(r.ok).toBe(true)
  return (await r.json()) as { id: string }
}
const openSession = async (page: Page, id: string) => {
  await showChat(page); await openSessionTab(page, id)
  const tab = page.getByTestId('code-session')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  return { tab, log: tab.locator('.ct-scroll'), msg: tab.getByLabel('Message to the session') }
}
/** Is the middle of this element what a click there would hit? */
const onTop = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!h && (e.contains(h) || h.contains(e)) })

test('a coding conversation keeps following new messages', async ({ page, env }) => {
  const { log, msg } = await openSession(page, (await session(env)).id)
  for (let i = 1; i <= 10; i++) {
    await msg.fill(`msg ${i}`); await msg.press('Enter')
    await expect(log).toContainText(`Fake session got: msg ${i}`)
  }
  await expect.poll(() => log.evaluate((e) => e.scrollHeight > e.clientHeight + 100 && e.scrollHeight - e.scrollTop - e.clientHeight <= 2)).toBe(true)
})

test('a waiting message taken back keeps its file, and Esc sends it again as it was', async ({ page, env }) => {
  const s = await session(env)
  const { tab, msg } = await openSession(page, s.id)
  await msg.fill('this needs approval'); await msg.press('Enter')
  await expect(tab.locator('.approval.pending')).toBeVisible()
  await tab.getByTestId('ct-file-input').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  const chip = tab.locator('.ct-composer').getByText('note.txt')
  await expect(chip).toBeVisible()
  const sends: Record<string, unknown>[] = []
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith(`/sessions/${s.id}/send`)) sends.push(r.postDataJSON() as Record<string, unknown>) })
  await msg.fill('review this file'); await msg.press('ControlOrMeta+Enter')
  await expect.poll(() => sends.length).toBe(1)
  await expect(chip).toHaveCount(0)
  await msg.press('ArrowUp')
  await expect(msg).toHaveValue('review this file')
  await expect(chip).toBeVisible()
  await msg.press('Escape')
  await expect.poll(() => sends.length).toBe(2)
  const same = ({ text, hold, attachments }: Record<string, unknown>) => ({ text, hold, attachments })
  expect(same(sends[1]!)).toEqual(same(sends[0]!))
  expect(sends[0]).toMatchObject({ hold: true, attachments: [expect.any(String)] })
  await expect(chip).toHaveCount(0)
})

test('beside a Diff in a 900px window the message box keeps its buttons on one line', async ({ page, env }) => {
  const { tab, msg } = await openSession(page, (await session(env)).id)
  await setMainSize(env.app, page, 900, 600)
  await msg.fill('/diff'); await msg.press('Enter')
  await expect(page.getByRole('tab', { name: /Diff/ }).first()).toBeVisible()
  await expect.poll(async () => { const t = await tab.locator('.ct-composer .cshell-bar button:visible').evaluateAll((l) => l.map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2 })); return t.length > 3 && Math.max(...t) - Math.min(...t) < 4 }).toBe(true)
})

test('the New tab: ten shortcuts at most, none twice, and Undo brings back only the removed one', async ({ page }) => {
  const seed = async (names: string[]) => {
    await page.evaluate(([n, b]) => localStorage.setItem('boathouse.ntp', JSON.stringify({ mine: (n as string[]).map((title) => ({ title, url: `${b as string}/${title}` })), hidden: [], off: ['sites'] })), [names, base])
    await page.reload(); await page.locator('.rail').waitFor()
  }
  const ntp = page.getByTestId('newtab'), names = () => ntp.locator('.ntp-sec[data-id="shortcuts"] .ntp-tile-t').allInnerTexts()
  const add = async (name: string, url: string) => {
    await ntp.getByTestId('ntp-customize').click()
    await page.getByRole('menuitem', { name: 'Add shortcut' }).click()
    const d = page.getByRole('dialog', { name: 'Add shortcut' })
    await d.getByLabel('Name').fill(name); await d.getByLabel('URL').fill(url)
    return d
  }
  await seed(['a0', 'a1', 'a2'])
  await openNewTab(page)
  const dup = await add('other', `${base}/a1`)
  await expect(dup.getByRole('alert')).toHaveText('You already have a shortcut to this page.')
  await expect(dup.getByRole('button', { name: 'Done' })).toBeDisabled()
  await dup.getByRole('button', { name: 'Cancel' }).click()
  const a1 = ntp.locator('.ntp-tilewrap', { hasText: 'a1' })
  await a1.hover(); await a1.getByRole('button', { name: 'More actions for a1' }).click()
  await page.getByRole('menuitem', { name: 'Remove' }).click()
  await (await add('later', `${base}/later`)).getByRole('button', { name: 'Done' }).click()
  await expect.poll(names).toEqual(['a0', 'a2', 'later'])
  await page.locator('[data-sileo-button]', { hasText: 'Undo' }).last().click()
  await expect.poll(names).toEqual(['a0', 'a1', 'a2', 'later'])
  await seed(Array.from({ length: 10 }, (_, i) => `b${i}`))
  await openNewTab(page)
  await expect(ntp.locator('.ntp-sec[data-id="shortcuts"] .ntp-tilewrap')).toHaveCount(10)
  await ntp.getByTestId('ntp-customize').click()
  await expect(page.getByRole('menuitem', { name: 'Themes and colors' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Add shortcut' })).toHaveCount(0) // full
})

test('a tab\'s right-click menu is over the web toolbar, with one Mute', async ({ page }) => {
  await openNewTab(page); await gotoUrl(page, `${base}/one`)
  await openNewTab(page); await gotoUrl(page, `${base}/two`)
  await setLayout(page, 'split')
  await page.locator('.top-rail .bs-tab').first().click({ button: 'right' })
  const menu = page.locator('.bs-menu')
  await expect(menu).toBeVisible()
  await expect.poll(() => onTop(page, '.bs-menu [role="menuitem"]')).toBe(true)
  await expect(menu.getByRole('menuitem', { name: 'Mute site' })).toHaveCount(1)
})

test('setup opens over Settings and gives it back; the window buttons stay in reach', async ({ page, env }) => {
  await setMainSize(env.app, page, 1300, 850)
  await openSettingsPage(page, 'General')
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  if (process.platform === 'linux') {
    expect(await onTop(page, '.win-ctl button:last-child')).toBe(true)
    const ctl = (await page.locator('.win-ctl button').last().boundingBox())!, box = (await settings.boundingBox())!
    expect(ctl.y + ctl.height).toBeLessThanOrEqual(box.y) // the window's buttons are above Settings, not on its edge
  }
  await page.getByRole('button', { name: 'Run setup again' }).click()
  await expect(page.getByRole('dialog', { name: 'Setup' })).toBeVisible()
  await expect(settings).toHaveCount(0)
  await expect.poll(() => onTop(page, '.setup-page')).toBe(true)
  if (process.platform === 'linux') expect(await onTop(page, '.win-ctl button:last-child')).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Setup' })).toHaveCount(0)
  await expect(settings).toBeVisible()
  await page.waitForTimeout(1500) // and it stays: leaving setup refreshes the Bots, which must not move on to the chat
  await expect(settings).toBeVisible()
  await page.getByRole('button', { name: 'Run setup again' }).click()
  await page.getByRole('dialog', { name: 'Setup' }).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Setup' })).toHaveCount(0)
  await expect(settings).toHaveCount(0) // Start goes to the chat
})

test('Settings: Esc while recording a shortcut stays in Settings, and search lands on the row', async ({ page }) => {
  await openSettingsPage(page, 'General')
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  const find = async (q: string, name: string | RegExp) => {
    await settings.getByRole('combobox').first().fill(q)
    await page.getByRole('option', { name }).first().click()
  }
  const inView = (id: string) => expect.poll(() => settings.locator(`[data-setting="${id}"]`).first().evaluate((e) => { const r = e.getBoundingClientRect(); return r.top > 40 && r.bottom < innerHeight }).catch(() => false), { timeout: 15_000 }).toBe(true)
  await find('font', /^Font/)
  await page.waitForTimeout(1500) // the theme list above it has loaded by now
  await expect(settings.locator('.settings-page [data-setting][tabindex="-1"]').first()).toBeInViewport()
  await find('Permissions for new coding', /Permissions for new coding sessions/)
  await inView('coding.permission-default')
  await openSettingsPage(page, 'Keybindings')
  const rec = settings.getByRole('button', { name: /^Quick entry shortcut/ })
  await rec.click()
  await expect(rec).toContainText('Press the new shortcut')
  await page.keyboard.press('Escape')
  await expect(rec).not.toContainText('Press the new shortcut')
  await expect(settings).toBeVisible()
  if (process.platform === 'linux') await expect(rec).toHaveText('Alt + Space')
  const rule = settings.getByRole('button', { name: /Click to change\.$/ }).last() // a command's key, further down
  await rule.click(); await page.keyboard.press('Escape')
  await expect(settings).toBeVisible()
})
