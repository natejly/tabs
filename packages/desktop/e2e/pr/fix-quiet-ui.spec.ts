import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// Quiet UI: no shimmer in coding sessions, no in-app toast for what a system notification already says, errors and undo toasts kept.
// Real server, fake engine. The system banner is captured at `Notification.prototype.show` in the main process, so nothing reaches Notification Center.
// `document.hasFocus` and the window's `isFocused` are pinned so the run does not depend on real focus.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-qu-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
type Env = { url: string; token: string; throwaway: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const sessions = (env: Env): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
const byTitle = async (env: Env, t: string) => (await sessions(env)).find((s) => s.title === t)
const toasts = (page: Page) => page.locator('[data-sileo-toast]:not([data-exiting="true"])')
const banners = (env: Env) => env.app.evaluate(() => (globalThis as unknown as { __notes?: string[] }).__notes ?? [])
const stopAll = async (env: Env) => { await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined); for (const x of await sessions(env)) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined) }
const steer = async (env: Env, id: string, text: string) => { // a finished session is resumed with the text, a live one steered
  const s = await call(env, 'GET', `/api/claude-code/sessions/${id}`)
  return s.live ? call(env, 'POST', `/api/claude-code/sessions/${id}/steer`, { text, priority: 'now' }) : call(env, 'POST', `/api/claude-code/sessions/${id}/resume`, { prompt: text })
}

async function present(page: Page, env: Env, here: boolean): Promise<void> {
  await page.evaluate((f) => { (Document.prototype as unknown as { hasFocus(): boolean }).hasFocus = () => f }, here)
  await env.app.evaluate(({ BrowserWindow }, f) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; (w as unknown as { isFocused(): boolean }).isFocused = () => f }, here)
}
const captureBanners = (env: Env) => env.app.evaluate(({ Notification }) => {
  const g = globalThis as unknown as { __notes?: string[] }
  g.__notes = []
  Notification.prototype.show = function (this: { body: string }) { g.__notes!.push(this.body) }
})

async function startOne(page: Page, env: Env, title: string): Promise<any> {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo(title) })
  writeFileSync(env.fakeScript, JSON.stringify({ s: { match: `zz-${title}`, tool: 'code', input: { action: 'start', repo: title, prompt: `Do ${title}`, title, worktree: 'none' } } }))
  await showChat(page)
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = page.locator('.composer textarea')
  await box.fill(`zz-${title}`); await box.press('Enter')
  await expect.poll(async () => { const b = page.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }); return !!(await byTitle(env, title)) }, { timeout: 40_000 }).toBe(true)
  return byTitle(env, title)
}

test('a running coding session has no shimmer: the Working line and the live row are static', async ({ page, env }) => {
  test.setTimeout(120_000)
  const s = await startOne(page, env, 'quietrun')
  try {
    await openSessionTab(page, s.id)
    const tab = page.getByTestId('code-session')
    await expect(tab.locator('.ct-status').first()).toContainText('·', { timeout: 30_000 }) // "Working · 0:12": running is still readable
    const probe = () => page.evaluate(() => ({
      anims: [...document.querySelectorAll('.ct-status, [data-testid="tl-live"]')].flatMap((el) => el.getAnimations({ subtree: true })).length,
      shine: document.querySelectorAll('.tl-shine').length,
      rule: [...document.styleSheets].some((sh) => { try { return [...sh.cssRules].some((r) => r instanceof CSSKeyframesRule && r.name === 'tl-shine') } catch { return false } }),
    }))
    expect(await probe()).toEqual({ anims: 0, shine: 0, rule: false })
    await page.waitForTimeout(2500) // the clock ticks; still nothing sweeps
    expect(await probe()).toEqual({ anims: 0, shine: 0, rule: false })
  } finally { await stopAll(env) }
})

test('no in-app toast for a finished or waiting coding session: the system banner and the bell say it', async ({ page, env }) => {
  test.setTimeout(180_000)
  const s = await startOne(page, env, 'quietnote')
  try {
    await captureBanners(env)
    await present(page, env, true) // in the app, on the chat, not on that session's tab
    await steer(env, s.id, 'just finish')
    await expect.poll(() => banners(env), { timeout: 40_000 }).toContain('Finished: quietnote') // in the app but elsewhere: the banner, not a toast
    await page.waitForTimeout(2000)
    await expect(toasts(page)).toHaveCount(0)

    await openBotChat(page, 'Bot 08') // another Bot is in front: the ask used to raise the Waiting toast
    await steer(env, s.id, 'this needs approval')
    await expect.poll(() => banners(env), { timeout: 40_000 }).toContain('Needs your approval: quietnote')
    await expect(page.locator('.rail').getByRole('button', { name: /Waiting for you/ })).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(2000) // past the old toast's 0.9 s batch window
    await expect(toasts(page).filter({ hasText: /needs you|Finished|Needs your approval/ })).toHaveCount(0)
  } finally { await present(page, env, true); await stopAll(env) }
})

test.describe('feedback toasts stay', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => { location.hash = '#primitives' })
    await page.reload()
    await expect(page.locator('#prim')).toBeVisible()
  })
  test.afterEach(async ({ page }) => { await page.evaluate(() => { location.hash = '' }); await page.reload() })

  test('an error toast still appears and stays; an undo toast still carries Undo', async ({ page }) => {
    await page.getByTestId('p-toast-err').click()
    const err = toasts(page).filter({ hasText: 'Could not send' })
    await expect(err).toBeVisible()
    await expect(page.getByRole('alert')).toHaveText('Could not send')
    await page.getByTestId('p-toast').click()
    await expect(toasts(page).filter({ hasText: 'Chat archived' }).locator('[data-sileo-button]')).toHaveText('Undo')
  })
})
