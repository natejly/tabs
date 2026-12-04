import { expect, test } from '../fixtures'
import { openNewTab, openSessions, openStagePanel } from '../stage'
import { stub } from '../codeSessionStub'

// Mod Left / Mod Right step to the previous / next tab in strip order (wrapping, like Ctrl+Tab); with text in the message box the caret keeps them.
test('Mod+Left/Right cycle the tabs like Ctrl+Tab and leave a typed message alone', async ({ page }) => {
  test.setTimeout(120_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.cs-chat')).toBeVisible()
  await openStagePanel(page, 'Details')
  await openNewTab(page)
  await openStagePanel(page, 'Library')
  const tabs = page.locator('.top-rail .bs-tab')
  await expect(async () => expect(await tabs.count()).toBeGreaterThanOrEqual(2)).toPass()
  const strip = () => tabs.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId))
  const cur = async () => page.locator('.top-rail .bs-tab.on').first().getAttribute('data-tab-id')
  const ids = await strip()
  const step = async (key: string, from: string | null, dir: 1 | -1) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(key)
    await expect.poll(cur).toBe(ids[(ids.indexOf(from!) + dir + ids.length) % ids.length])
    return cur()
  }
  let at = await cur()
  // A full lap forward, then back, wraps at both ends exactly as Ctrl+Tab does.
  for (let i = 0; i < ids.length; i++) at = await step('ControlOrMeta+ArrowRight', at, 1)
  for (let i = 0; i < ids.length; i++) at = await step('ControlOrMeta+ArrowLeft', at, -1)
  const viaCtrlTab = await step('Control+Tab', at, 1)
  expect(await step('ControlOrMeta+ArrowLeft', viaCtrlTab, -1)).toBe(at)

  // Text in the message box: Mod+Left is the caret's, so the tab stays.
  const box = page.locator('.composer textarea').first()
  const before = await cur() // read while the strip shows its front tab
  const narrow = (await page.locator('.chat-stage[data-narrow]').count()) > 0 // at 900px the chat takes the window: no tab is "on" and nothing is there to step to
  if (!(await box.isVisible())) await page.keyboard.press('ControlOrMeta+l') // focus-composer brings the chat back
  await expect(box).toBeVisible()
  await box.fill('hello')
  await box.press('ControlOrMeta+ArrowLeft')
  await page.waitForTimeout(300) // a late React update would show here
  if (narrow) await expect(box).toBeVisible()
  else expect(await cur()).toBe(before)
  expect(await box.inputValue()).toBe('hello')
  expect(await box.evaluate((t: HTMLTextAreaElement) => t.selectionStart)).toBe(0) // the caret moved (line start, or word start off the Mac)
  await box.fill('')
  await box.press('ControlOrMeta+ArrowRight') // empty: it switches
  if (narrow) { await expect(box).toBeVisible(); return } // no strip in front: the key stays with the page
  await expect.poll(cur).toBe(ids[(ids.indexOf(before!) + 1) % ids.length])
})

// ⌘J (Ctrl+J off the Mac) shows or hides the coding tab's docked terminal however the tab was reached: after a strip click, Ctrl+Tab, Mod+Arrow or the palette focus is not in the tab.
test('Mod+J toggles the docked terminal of the front coding tab after every way of switching to it', async ({ page, env }) => {
  test.setTimeout(180_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'WebSocket connection' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  const dock = page.getByTestId('ct-dock')
  await expect(tab).toBeVisible()
  const codeId = await page.locator('.top-rail .bs-tab.on').first().getAttribute('data-tab-id')
  const away = async () => { // leave for another tab (the Library), so coming back is a real switch
    await page.keyboard.press('ControlOrMeta+t')
    await expect(page.locator(`.top-rail .bs-tab.on:not([data-tab-id="${codeId}"])`).first()).toBeVisible()
  }
  const strip = () => page.locator(`.top-rail .bs-tab[data-tab-id="${codeId}"]`)
  const routes: [string, () => Promise<void>][] = [
    ['strip click', async () => { await strip().click() }],
    ['Ctrl+Tab', async () => { while ((await page.locator('.top-rail .bs-tab.on').first().getAttribute('data-tab-id')) !== codeId) await page.keyboard.press('Control+Tab') }],
    ['Mod+Arrow', async () => { while ((await page.locator('.top-rail .bs-tab.on').first().getAttribute('data-tab-id')) !== codeId) await page.keyboard.press('ControlOrMeta+ArrowLeft') }],
    ['Mod+Shift+]', async () => { while ((await page.locator('.top-rail .bs-tab.on').first().getAttribute('data-tab-id')) !== codeId) await page.keyboard.press('ControlOrMeta+Shift+]') }],
  ]
  for (const [name, go] of routes) {
    await away()
    await go()
    await expect(strip()).toHaveClass(/\bon\b/)
    await expect(tab, name).toBeVisible()
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))) // the tab left behind drops its focus a frame after the switch
    await page.keyboard.press('ControlOrMeta+j')
    await expect(dock, `${name}: open`).toBeVisible()
    await page.keyboard.press('ControlOrMeta+j') // from inside the dock's own terminal
    await expect(dock, `${name}: close`).toBeHidden()
    await expect(tab.locator('.ct-composer textarea'), `${name}: focus back in the message box`).toBeFocused()
  }
})

// Mod+Shift+A is the app's jump to the waiting approval (KeyNav) and the coding tab's "focus the pending request". When the key reaches the tab and the tab has a request, the tab wins; else the app's jump acts.
// The cards are stand-ins (same classes the two handlers look for) so the order is what is tested, not a session's approval flow.
test('Mod+Shift+A in a coding tab focuses that tab\'s own request over the app-wide one; without one the app-wide jump acts', async ({ page, env }) => {
  test.setTimeout(180_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'WebSocket connection' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  await page.evaluate(() => {
    const mk = (id: string) => { const d = document.createElement('div'); d.className = 'approval pending'; d.tabIndex = 0; d.id = id; return d }
    const own = document.createElement('div'); own.className = 'ct-ask'; own.id = 'own-ask'; own.appendChild(mk('tab-card'))
    document.querySelector('[data-testid="code-session"]')!.appendChild(own)
    document.body.appendChild(mk('global-card')) // last in the document: what the app-wide jump takes
  })
  const focused = () => page.evaluate(() => document.activeElement?.id ?? '')
  await tab.locator('.ct-composer textarea').focus()
  await page.keyboard.press('ControlOrMeta+Shift+a')
  await expect.poll(focused).toBe('tab-card')
  await page.evaluate(() => document.getElementById('own-ask')!.remove())
  await tab.locator('.ct-composer textarea').focus()
  await page.keyboard.press('ControlOrMeta+Shift+a')
  await expect.poll(focused).toBe('global-card')
})

// A Dvorak keyboard: the key that types "j" sits at the C place. Mod+J must follow the letter.
test('Mod+J follows the typed letter (Dvorak: key "j" at KeyC) in a coding tab', async ({ page, env }) => {
  test.setTimeout(180_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'WebSocket connection' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const dock = page.getByTestId('ct-dock')
  await expect(page.getByTestId('code-session')).toBeVisible()
  const press = (key: string, code: string) => page.evaluate(([key, code, mac]) => {
    (document.activeElement as HTMLElement | null)?.blur()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, [mac ? 'metaKey' : 'ctrlKey']: true }))
  }, [key, code, process.platform === 'darwin'] as const)
  await press('c', 'KeyJ') // the J place types "c" there: not the dock key
  await page.waitForTimeout(400)
  await expect(dock).toBeHidden()
  const wsFailed = page.waitForEvent('console', { predicate: (m) => m.text().includes('WebSocket connection'), timeout: 15_000 })
  await press('j', 'KeyC')
  await expect(dock).toBeVisible()
  await wsFailed // the stub has no shell socket: its failure must land inside this test, not in the next spec's console check
})
