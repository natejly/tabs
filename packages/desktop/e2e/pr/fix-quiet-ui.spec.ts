import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// Quiet UI: no shimmer in coding sessions; errors and undo toasts kept. Real server, fake engine.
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
const stopAll = async (env: Env) => { await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined); for (const x of await sessions(env)) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined) }
async function startOne(page: Page, env: Env, title: string): Promise<any> {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo(title) })
  writeFileSync(env.fakeScript, JSON.stringify({ s: { match: `zz-${title}`, tool: 'code', input: { action: 'start', repo: title, prompt: `Do ${title}`, title, worktree: 'none' } } }))
  await showChat(page)
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = shownChat(page).box
  await box.fill(`zz-${title}`); await box.press('Enter')
  await expect.poll(async () => { const b = page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }); return !!(await byTitle(env, title)) }, { timeout: 40_000 }).toBe(true)
  return byTitle(env, title)
}

test('a running coding session: the Working line is static and the live row moves only with the shared text shimmer', async ({ page, env }) => {
  test.setTimeout(120_000)
  const s = await startOne(page, env, 'quietrun')
  try {
    await openSessionTab(page, s.id)
    const tab = page.getByTestId('code-session')
    await expect(page.getByTestId('tl-live').first()).toBeVisible({ timeout: 30_000 })
    const probe = () => page.evaluate(() => ({
      anims: [...document.querySelectorAll('.ct-status, [data-testid="tl-live"]')].flatMap((el) => el.getAnimations({ subtree: true })).filter((a) => (a as CSSAnimation).animationName !== 'shimmer-text').length, // the live row's running step shimmers (feat-coding-live-shimmer)
      shine: document.querySelectorAll('.tl-shine').length,
      rule: [...document.styleSheets].some((sh) => { try { return [...sh.cssRules].some((r) => r instanceof CSSKeyframesRule && r.name === 'tl-shine') } catch { return false } }),
    }))
    expect(await probe()).toEqual({ anims: 0, shine: 0, rule: false })
    await page.waitForTimeout(2500) // the clock ticks; still nothing sweeps
    expect(await probe()).toEqual({ anims: 0, shine: 0, rule: false })
  } finally { await stopAll(env) }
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
