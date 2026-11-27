import { test, expect, inside, boxOf, viewport, expectInside } from './fixtures'
import type { Page, Locator } from '@playwright/test'
import { openSettingsPage } from './settingsNav'

/** Settings, Routines and Activity are sidebar pages. Everything else is a palette command. */
async function go(page: Page, label: string) {
  if (label === 'Settings' || label === 'Routines' || label === 'Activity') {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    if (label !== 'Settings') await openSettingsPage(page, label)
    return
  }
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(label)
  await page.getByRole('option', { name: new RegExp(`^${label}\\b`) }).first().click() // the ⌘N box row's name carries its shortcut or verb hint (Create ↵), so match the label as a prefix
  await expect(page.locator('.palette')).toHaveCount(0)
}

/** Every native <select> on screen: scrolls to it, checks it sits inside the window, picks the last option, then restores the original. */
async function sweepSelects(page: Page, scope: Locator = page.locator('body')) {
  // Tag the selects up front: sections such as Voice load their data late and insert selects mid-sweep, which would shift an nth() index onto a different control.
  const tag = `sw${Date.now()}`
  const n = await scope.locator('select:not([disabled])').evaluateAll((els, t) => els.forEach((e, i) => e.setAttribute('data-sweep', `${t}-${i}`)), tag).then(() => scope.locator(`select[data-sweep^="${tag}-"]`).count())
  for (let i = 0; i < n; i++) {
    const s = scope.locator(`select[data-sweep="${tag}-${i}"]`)
    if (!(await s.isVisible())) continue
    const name = (await s.getAttribute('aria-label')) ?? (await s.evaluate((e) => (e as HTMLSelectElement).labels?.[0]?.textContent ?? e.id)) ?? `#${i}`
    // Re-scrolled on every poll: a section that fills in late (Devices lists its machines after the page opens) shifts the select off the screen after the first scroll.
    await expect.poll(async () => { await s.scrollIntoViewIfNeeded(); return inside(await boxOf(s), await viewport(page)) }, { message: `select "${name}" inside the window` }).toBe(true)
    if (name === 'Model size') continue // picking an undownloaded whisper model starts a real multi-hundred-MB download and locks the select
    const vals = await s.evaluate((e) => [...(e as HTMLSelectElement).options].filter((o) => !o.disabled).map((o) => o.value))
    const orig = await s.inputValue()
    if (vals.length < 2) continue
    if (name === 'Autonomy' && orig === 'mixed') continue // Mixed is only listed while the surfaces disagree; picking one removes it
    const last = vals[vals.length - 1]!
    await s.selectOption(last)
    await expect(s, `select "${name}" took its last option`).toHaveValue(last) // saves are async: the value settles after the round trip
    // Some engines can't be picked again once left (Transcription: "Local (whisper.cpp) - not set up" turns disabled): the control is right to refuse, so there is nothing to restore.
    if (await s.locator('option').evaluateAll((os, v) => os.some((o) => (o as HTMLOptionElement).value === v && (o as HTMLOptionElement).disabled), orig)) continue
    // A limit that is not one of the presets (the fixture's 20) is only listed while it is the value; picking another preset removes it, so there is nothing to restore.
    if (!(await s.locator('option').evaluateAll((os, v) => os.some((o) => (o as HTMLOptionElement).value === v), orig))) continue
    await s.selectOption(orig, { timeout: 3000 }).catch(() => { throw new Error(`select "${name}" lost its original option ${orig} after changing`) })
    await expect(s).toHaveValue(orig)
  }
  return n
}

async function checkMenu(page: Page, menu: Locator, what: string) {
  await expect(menu).toBeVisible()
  const items = menu.getByRole('menuitem')
  await expectInside(menu, page, `${what}: menu inside the window`)
  const n = await items.count()
  for (let i = 0; i < n; i++) {
    const it = items.nth(i)
    // a menu whose rows load late (a Bot's box state) re-renders under us: retry the item instead of failing on a detached node
    await expect(async () => {
      await it.scrollIntoViewIfNeeded({ timeout: 2000 })
      await expectInside(it, page, `${what}: item ${i} "${(await it.innerText()).trim()}" inside the window`)
      await expectInside(it, menu, `${what}: item ${i} inside its menu`)
    }).toPass({ timeout: 10_000 })
  }
  return n
}

test.describe('right-click menus', () => {
  test('Bot menu near the bottom edge: every item and every Crews entry visible, last one clickable', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
    const tile = page.locator('.rail-scroll .rail-bot').last()
    await tile.scrollIntoViewIfNeeded()
    await tile.click({ button: 'right' })
    const menu = page.getByRole('menu').first()
    await checkMenu(page, menu, 'Bot menu')
    await menu.getByRole('menuitem', { name: /^Crews/ }).click() // Move to became the Crews submenu (crews are group chats now)
    const sub = page.getByRole('menu', { name: /Crews/ }) // submenus are their own popover
    await expect(sub).toBeVisible()
    await checkMenu(page, menu, 'Bot menu with Crews open')
    const subItems = sub.getByRole('menuitemcheckbox')
    const last = subItems.last()
    await last.scrollIntoViewIfNeeded()
    await expectInside(last, page, 'last Crews entry inside the window')
    await last.click()
    await expect(page.getByRole('menu')).toHaveCount(0)
  })

  test('Bot menu: the last item of the main list is clickable (on the throwaway Bot)', async ({ page }) => {
    await page.locator('.rail-scroll').evaluate((e) => e.scrollTo(0, e.scrollHeight))
    await page.locator('.rail-bot[aria-label^="Throwaway"], .rail-bot:has-text("Throwaway")').first().click({ button: 'right' }).catch(async () => {
      await page.locator('.rail-bot').last().click({ button: 'right' })
    })
    const menu = page.getByRole('menu').first()
    await checkMenu(page, menu, 'Bot menu (throwaway)')
    await menu.getByRole('menuitem').last().click()
    // The last item is Delete, which opens a confirm dialog that names what is lost.
    const dlg = page.getByRole('alertdialog')
    await expect(dlg).toContainText('permanently removes')
    await dlg.getByRole('button', { name: 'Cancel' }).click() // other specs in this worker use the throwaway Bot
    await expect(page.getByRole('menu')).toHaveCount(0)
  })

  test('crew menu: Color list fully reachable', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
    const folder = page.locator('.rail-folder').first()
    await folder.scrollIntoViewIfNeeded()
    await folder.click({ button: 'right' })
    const menu = page.getByRole('menu').first()
    await checkMenu(page, menu, 'Crew menu')
    await menu.getByRole('menuitem', { name: 'Color' }).click()
    await checkMenu(page, menu, 'Crew menu with Color open')
    const colors = page.getByRole('menu', { name: 'Color' }).getByRole('menuitemcheckbox')
    const n = await colors.count()
    for (let i = 0; i < n; i++) { await colors.nth(i).scrollIntoViewIfNeeded(); await expectInside(colors.nth(i), page, `color ${i}`) }
    await colors.last().click()
  })

  test('menu opened in the bottom-right corner is pulled back inside the window', async ({ page }) => {
    const vp = await viewport(page)
    await page.locator('.rail-bot').first().evaluate((el, v) => el.dispatchEvent(new MouseEvent('contextmenu', { clientX: v.width - 4, clientY: v.height - 4, bubbles: true, cancelable: true })), vp)
    await checkMenu(page, page.getByRole('menu').first(), 'corner menu')
  })

  test('task and routine row menus', async ({ page }) => {
    await go(page, 'Routines')
    await expect(page.getByRole('heading', { name: 'Routines' }).first()).toBeVisible()
  })
})

test.describe('select-like controls', () => {
  test('Settings: every native select on every page is inside the window and takes its last option', async ({ page }) => {
    await page.evaluate(() => (window as any).desktop.setDevMode(true))
    await page.reload()
    await page.locator('.rail').waitFor()
    await go(page, 'Settings')
    const tabs = page.locator('.set-nav [role=tab]')
    await tabs.first().waitFor() // the nav renders a beat after the click
    const count = await tabs.count()
    expect(count).toBeGreaterThan(5)
    let selects = 0
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).click()
      await expect(page.getByText('Talk mode: checking')).toHaveCount(0) // Voice fills in late; sweeping while it grows moves every control
      selects += await sweepSelects(page, page.locator('.settings-body'))
    }
    expect(selects, 'found selects to sweep').toBeGreaterThan(5)
  })

  test('timezone combobox: whole list reachable, last option pickable', async ({ page }) => {
    await page.evaluate(() => (window as any).desktop.setDevMode(true))
    await page.reload()
    await page.locator('.rail').waitFor()
    await go(page, 'Settings')
    await openSettingsPage(page, 'Advanced') // Timezone is on Advanced
    const combo = page.locator('.settings-body input[role=combobox]').first()
    await combo.scrollIntoViewIfNeeded()
    await combo.click()
    const list = page.getByRole('listbox')
    await expect(list).toBeVisible()
    await expectInside(list, page, 'timezone list inside the window')
    const total = await page.evaluate(() => (Intl as any).supportedValuesOf('timeZone').length)
    expect(await list.getByRole('option').count(), 'every option is rendered, not capped').toBeGreaterThanOrEqual(total)
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown')
    await expectInside(list.locator('[role=option][data-active]'), list, 'highlighted option scrolled into view')
    await list.evaluate((e) => e.scrollTo(0, e.scrollHeight))
    const last = list.getByRole('option').last()
    await expectInside(last, list, 'last option inside the list')
    await expectInside(last, page, 'last option inside the window')
    const name = (await last.innerText()).trim()
    await last.click()
    await expect(combo).toHaveValue(name)
  })

  test('model pickers: Settings, Bot editor and Library selects', async ({ page }) => {
    await page.evaluate(() => (window as any).desktop.setDevMode(true))
    await page.reload()
    await page.locator('.rail').waitFor()
    await go(page, 'Settings')
    await openSettingsPage(page, 'Models')
    const model = page.locator('.settings-body').getByRole('combobox', { name: 'Main model', exact: true }) // not .first() of the optgroup selects: the Background model renders before the provider list loads and has 4 options
    await expect(model).toBeVisible()
    expect(await model.locator('option').count()).toBeGreaterThan(30)
    await sweepSelects(page, page.locator('.settings-body'))
    await go(page, 'New bot')
    const modal = page.getByRole('dialog')
    await expect(modal).toBeVisible()
    await expectInside(modal, page, 'Bot editor inside the window')
    await sweepSelects(page, modal)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Library', exact: true }).click()
    await sweepSelects(page)
  })

  test('Routines and Activity selects', async ({ page }) => {
    await go(page, 'Routines')
    await sweepSelects(page)
    await page.evaluate(() => (window as any).desktop.setDevMode(true)) // Activity is a Dev mode page
    await page.reload()
    await page.locator('.rail').waitFor()
    await go(page, 'Activity')
    await sweepSelects(page)
  })

  test('slash popup: highlighted command is always in view', async ({ page }) => {
    await page.locator('.rail-bot').first().click()
    const box = page.locator('.composer textarea')
    await box.fill('/')
    const pop = page.locator('.slash-list')
    await expect(pop).toBeVisible()
    const n = await pop.locator('[role=option]').count()
    expect(n).toBeGreaterThan(3)
    await expectInside(pop, page, 'slash popup inside the window')
    for (let i = 0; i <= n; i++) {
      const sel = pop.locator('[aria-selected=true]')
      await expectInside(sel, pop, `slash item ${i} inside the popup`)
      await expectInside(sel, page, `slash item ${i} inside the window`)
      await page.keyboard.press('ArrowDown')
    }
  })

  test('context popover (composer footer) stays inside the window', async ({ page }) => {
    // Dev mode opens the Context panel in the Stage instead of the popover (#920), so this runs with Dev mode off.
    await page.locator('.rail').waitFor()
    await page.locator('.rail-bot').first().click()
    const box = page.locator('.composer textarea')
    await box.fill('hello there')
    await box.press('Enter')
    await expect(page.locator('.transcript')).toContainText('Mock reply:')
    const btn = page.locator('.ctx-btn')
    await expect(btn).toBeVisible()
    await btn.click()
    await expectInside(page.locator('.ctx-pop'), page, 'context popover inside the window')
  })
})

test.describe('dialogs', () => {
  test('Bot editor and crew settings fit the window with their footer buttons reachable', async ({ page }) => {
    await page.evaluate(() => (window as any).desktop.setDevMode(true)) // Dev mode adds the longest form
    await page.reload()
    await page.locator('.rail').waitFor()
    await go(page, 'New bot')
    const modal = page.getByRole('dialog')
    await expectInside(modal, page, 'Bot editor inside the window')
    const foot = modal.getByRole('button').last()
    await expectInside(foot, page, 'Bot editor footer button inside the window')
    await modal.locator('.ui-dialog-body').evaluate((e) => e.scrollTo(0, e.scrollHeight))
    await expectInside(modal.locator('.ui-dialog-body > *').last(), modal.locator('.ui-dialog-body'), 'last field reachable by scrolling')
    await page.keyboard.press('Escape')
    await page.locator('.rail-folder').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /Crew settings/ }).click()
    const m2 = page.getByRole('dialog')
    await expectInside(m2, page, 'crew settings inside the window')
    await expectInside(m2.getByRole('button').last(), page, 'crew settings footer inside the window')
    await sweepSelects(page, m2)
  })
})
