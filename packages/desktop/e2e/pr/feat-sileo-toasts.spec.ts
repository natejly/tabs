import { mkdirSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../fixtures'

// The app's one toast system is sileo (lib/toast.tsx): sentence case, stacking, errors that stay until dismissed (click, Enter, Escape) and are announced assertively, undo.
// Info toasts run on the real app (⌘⇧T); error/undo run on the dev `#primitives` gallery, which mounts the same ToastLayer.
const SHOTS = process.env.SHOTS ?? '/Users/natejly/Desktop/personal-agent/qa-shots/sileo-toasts'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const lum = (c: string) => { const [r, g, b] = c.match(/[\d.]+/g)!.slice(0, 3).map((v) => { const x = Number(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
const contrast = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05) }
const colors = (l: Locator) => l.evaluate((e) => { const s = getComputedStyle(e); return { color: s.color, bg: s.backgroundColor, fill: s.fill } })
// #1184: the goo canvas (pill) is hidden; the card is the toast's ::before, painted --surface-2
const cardFill = (l: Locator) => l.evaluate((e) => getComputedStyle(e, '::before').backgroundColor)
const toasts = (page: Page) => page.locator('[data-sileo-toast]:not([data-exiting="true"])')
const shot = async (page: Page, name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(900); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` }) } // spring settles first

test('an info toast is sentence case, matches the app surface and closes itself', async ({ page }) => {
  await page.keyboard.press(`${MOD}+Alt+Shift+d`)
  const t = toasts(page).filter({ hasText: 'Dev mode on' })
  await expect(t).toBeVisible()
  const title = t.locator('[data-sileo-title]').first()
  await expect(title).toHaveText('Dev mode on')
  expect(await title.evaluate((e) => getComputedStyle(e).textTransform)).toBe('none')
  const fill = await cardFill(t)
  const surface = await page.evaluate(() => {
    const probe = Object.assign(document.createElement('i'), { style: 'background: var(--surface-2)' }); document.body.append(probe)
    const s = getComputedStyle(probe).backgroundColor; probe.remove()
    return s
  })
  expect(fill).toBe(surface)
  await shot(page, 'info')
  await expect(t).toHaveCount(0, { timeout: 12_000 }) // default 4 s plus the exit
  await page.keyboard.press(`${MOD}+Alt+Shift+d`) // leave Dev mode as found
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
    const btn = t.locator('[data-sileo-button]')
    await expect(btn).toBeVisible()
    await page.waitForTimeout(900)
    await shot(page, 'undo')
    const fill = await cardFill(t)
    const label = await colors(btn)
    const note = (n: string, v: number) => console.log(`CONTRAST ${test.info().project.name} ${n} ${v.toFixed(2)}`)
    for (const [name, c] of [['title', (await colors(t.locator('[data-sileo-title]').first())).color], ['description', (await colors(t.locator('[data-sileo-description]'))).color]] as const) { note(name, contrast(c, fill)); expect(contrast(c, fill), name).toBeGreaterThanOrEqual(4.5) }
    note('button', contrast(label.color, label.bg)); expect(contrast(label.color, label.bg), 'button label').toBeGreaterThanOrEqual(4.5)
    expect(await btn.evaluate((e) => ({ td: getComputedStyle(e).textDecorationLine, w: e.getBoundingClientRect().width, pw: e.parentElement!.getBoundingClientRect().width }))).toMatchObject({ td: 'none' })
    expect(await btn.evaluate((e) => e.getBoundingClientRect().width < e.parentElement!.getBoundingClientRect().width - 40), 'button is not full width').toBe(true)
    await btn.click()
    await expect(page.getByTestId('p-last')).toHaveText('Undo')
    await expect(t).toHaveCount(0)
  })

  for (const [id, kind] of [['p-toast-long-err', 'error'], ['p-toast-long', 'info']] as const) {
    test(`a long ${kind} message is fully readable and stays inside the window`, async ({ page }) => {
      await page.getByTestId(id).click()
      const t = toasts(page).first()
      const desc = t.locator('[data-sileo-description]')
      await expect(desc).toBeVisible()
      await expect(t).toHaveAttribute('data-expanded', 'true')
      await page.waitForTimeout(900)
      const measure = () => page.evaluate(() => {
        const r = (e: Element) => e.getBoundingClientRect()
        const t = document.querySelector('[data-sileo-toast]')!, d = t.querySelector('[data-sileo-description]')!
        return { t: r(t).toJSON(), d: r(d).toJSON(), clipped: d.scrollHeight > d.clientHeight + 1 || d.scrollWidth > d.clientWidth + 1, w: innerWidth, h: innerHeight }
      })
      // the spring and the text fade take a moment, longer under load: measure once the text sits inside the body
      await expect.poll(async () => { const m = await measure(); return m.d.top >= m.t.top - 1 && m.d.bottom <= m.t.bottom + 1 }, { timeout: 8000 }).toBe(true)
      // the title is the message's first line, cut with an ellipsis; the description carries the whole message (#1184)
      const full = (await desc.textContent())!
      expect(full.length).toBeGreaterThanOrEqual(120)
      expect(full.startsWith((await t.locator('[data-sileo-title]').first().textContent())!.replace(/…$/, '').trim()), 'title is the start of the message').toBe(true)
      await shot(page, `long-${kind}`)
      const m = await measure()
      expect(m.clipped, 'description is not clipped').toBe(false)
      expect(m.t.left).toBeGreaterThanOrEqual(0); expect(m.t.top).toBeGreaterThanOrEqual(0); expect(m.t.right).toBeLessThanOrEqual(m.w); expect(m.t.bottom).toBeLessThanOrEqual(m.h)
      expect(m.d.top).toBeGreaterThanOrEqual(m.t.top - 1); expect(m.d.bottom).toBeLessThanOrEqual(m.t.bottom + 1) // the text sits inside the toast body
      const fill = await cardFill(t)
      expect(contrast((await colors(desc)).color, fill), 'description contrast').toBeGreaterThanOrEqual(4.5)
      expect(contrast((await colors(t.locator('[data-sileo-title]').first())).color, fill), 'title contrast').toBeGreaterThanOrEqual(4.5)
    })
  }

  test('Escape leaves an error alone in a text field and while a dialog is open', async ({ page }) => {
    const err = toasts(page).filter({ hasText: 'Could not send' })
    await page.getByTestId('p-toast-err').click()
    await expect(err).toBeVisible()
    await page.getByTestId('p-ta').focus()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    await expect(err).toBeVisible()
    await page.getByTestId('p-dlg-sm').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.waitForTimeout(400)
    await expect(err).toBeVisible() // the dialog took that Escape
    await page.getByTestId('p-ta').blur()
    await page.keyboard.press('Escape')
    await expect(err).toHaveCount(0)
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
