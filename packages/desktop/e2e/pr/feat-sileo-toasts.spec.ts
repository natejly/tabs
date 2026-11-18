import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures'

// The app's one toast system is sileo (lib/toast.tsx): sentence case, stacking, errors that stay until dismissed (click, Enter, Escape) and are announced assertively, undo.
// Info toasts run on the real app (⌘⇧T); error/undo run on the dev `#primitives` gallery, which mounts the same ToastLayer.
const SHOTS = process.env.SHOTS ?? '/Users/natejly/Desktop/personal-agent/qa-shots/sileo-toasts'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const toasts = (page: Page) => page.locator('[data-sileo-toast]:not([data-exiting="true"])')
const shot = async (page: Page, name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(900); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` }) } // spring settles first

test('an info toast is sentence case, matches the app surface and closes itself', async ({ page }) => {
  await page.keyboard.press(`${MOD}+Shift+t`)
  const t = toasts(page).filter({ hasText: 'Dev mode on' })
  await expect(t).toBeVisible()
  const title = t.locator('[data-sileo-title]').first()
  await expect(title).toHaveText('Dev mode on')
  expect(await title.evaluate((e) => getComputedStyle(e).textTransform)).toBe('none')
  const [fill, surface] = await page.evaluate(() => {
    const p = document.querySelector('[data-sileo-toast] [data-sileo-pill]')!
    const probe = Object.assign(document.createElement('i'), { style: 'background: var(--surface-2)' }); document.body.append(probe)
    const s = getComputedStyle(probe).backgroundColor; probe.remove()
    return [getComputedStyle(p).fill, s]
  })
  expect(fill).toBe(surface)
  await shot(page, 'info')
  await expect(t).toHaveCount(0, { timeout: 12_000 }) // default 4 s plus the exit
  await page.keyboard.press(`${MOD}+Shift+t`) // leave Dev mode as found
  await expect(toasts(page).filter({ hasText: 'Dev mode off' })).toBeVisible()
})

test.describe('gallery toasts', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => { location.hash = '#primitives' })
    await page.reload()
    await expect(page.locator('#prim')).toBeVisible()
  })
  test.afterEach(async ({ page }) => { await page.evaluate(() => { location.hash = '' }); await page.reload() })

  test('an error stays past 6 s, is an assertive alert, and dismisses by Escape, Enter and click', async ({ page }) => {
    const err = toasts(page).filter({ hasText: 'Could not send' })
    await page.getByTestId('p-toast-err').click()
    await expect(err).toBeVisible()
    await expect(page.getByRole('alert')).toHaveText('Could not send')
    await page.waitForTimeout(6500) // sileo's own default would have closed it by now
    await expect(err).toBeVisible()
    await shot(page, 'error')
    await page.keyboard.press('Escape')
    await expect(err).toHaveCount(0)
    await page.getByTestId('p-toast-err').click()
    await err.focus(); await page.keyboard.press('Enter')
    await expect(err).toHaveCount(0)
    await page.getByTestId('p-toast-err').click()
    await err.click()
    await expect(err).toHaveCount(0)
  })

  test('an undo toast button runs the action and closes the toast', async ({ page }) => {
    await page.getByTestId('p-toast').click()
    const t = toasts(page).filter({ hasText: 'Chat archived' })
    await expect(t).toBeVisible()
    await shot(page, 'undo')
    await t.locator('[data-sileo-button]').click()
    await expect(page.getByTestId('p-last')).toHaveText('Undo')
    await expect(t).toHaveCount(0)
  })

  test('two toasts stack instead of replacing each other', async ({ page }) => {
    await page.getByTestId('p-toast').click()
    await page.getByTestId('p-toast').click()
    await page.getByTestId('p-toast-err').click()
    await expect(toasts(page)).toHaveCount(3)
    await shot(page, 'stack')
    await page.keyboard.press('Escape')
    await expect(toasts(page)).toHaveCount(2)
  })
})
