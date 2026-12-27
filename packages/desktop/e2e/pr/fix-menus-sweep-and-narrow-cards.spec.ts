import { GOLDEN } from '../../../../scripts/genui-bench/golden'
import { deleteBotsItCreates, expect, setMainSize, shownChat, SHOWN_CHAT, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { sweepSelects } from '../sweepSelects'

deleteBotsItCreates()

const api = async (env: { url: string; token: string }, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}

test.describe('select sweep (e2e/sweepSelects.ts)', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => window.desktop.setDevMode(true)) // the state menus.spec.ts sweeps in
    await page.reload()
    await page.locator('.rail').waitFor()
  })

  test('Document search asks before it switches, and Cancel leaves it as it was, also on the server', async ({ page, env }) => {
    const chosen = async () => (await api(env, 'GET', '/api/capabilities') as { id: string; global: string }[]).find((s) => s.id === 'retrieval')!.global
    const before = await chosen()
    await openSettingsPage(page, 'Advanced')
    const body = page.locator('.settings-body')
    const engine = body.getByLabel('Document search engine')
    await expect(engine).toHaveValue(before)
    const r = await sweepSelects(page, body)
    expect(r.asked).toEqual(['Document search engine'])
    await expect(engine).toHaveValue(before)
    await expect(body.getByText(/^Switch search to /)).toHaveCount(0)
    expect(await chosen()).toBe(before)
  })

  test('selects that ask only on the way back are put back', async ({ page }) => {
    await openSettingsPage(page, 'Coding') // opens its More group
    const body = page.locator('.settings-body')
    const mode = body.getByLabel('When a session wants to act'), terminals = body.getByLabel('Terminal approvals')
    const before = [await mode.inputValue(), await terminals.inputValue()]
    expect((await sweepSelects(page, body)).asked).toEqual(expect.arrayContaining(['When a session wants to act', 'Terminal approvals']))
    expect([await mode.inputValue(), await terminals.inputValue()]).toEqual(before)
  })

  test('Session terminal and Default Bot for sessions keep what is picked, also on the server', async ({ page, env }) => {
    const saved = async () => (await api(env, 'GET', '/api/claude-code/config')) as { interactive?: boolean; defaultAgentId?: string }
    const bot = await api(env, 'POST', '/api/agents', { name: 'Session host', purpose: 'test' }) as { id: string }
    const before = await saved()
    await openSettingsPage(page, 'Coding')
    const body = page.locator('.settings-body')
    const terminal = body.getByLabel('Session terminal'), host = body.getByLabel('Default Bot for sessions')
    await terminal.selectOption('live')
    await expect.poll(async () => (await saved()).interactive).toBe(true)
    await expect(terminal).toHaveValue('live')
    await host.selectOption(bot.id)
    await expect.poll(async () => (await saved()).defaultAgentId).toBe(bot.id)
    await expect(host).toHaveValue(bot.id)
    expect((await saved()).interactive, 'the second save keeps the first').toBe(true)
    await terminal.selectOption('headless')
    await host.selectOption('')
    await expect.poll(async () => { const c = await saved(); return [!!c.interactive, c.defaultAgentId ?? ''] }).toEqual([!!before.interactive, before.defaultAgentId ?? ''])
  })

  test('approvals by area: the group is rebuilt and folds shut under the sweep, and every area is still swept', async ({ page, env }) => {
    const before = (await api(env, 'GET', '/api/settings')).approvalModes
    await openSettingsPage(page, 'Safety') // opens its More group
    const body = page.locator('.settings-body')
    const areas = await body.locator('[data-setting^="autonomy.mode."] select').count()
    expect(areas).toBeGreaterThan(5)
    expect((await sweepSelects(page, body)).count).toBeGreaterThanOrEqual(areas)
    expect((await api(env, 'GET', '/api/settings')).approvalModes).toEqual(before)
  })
})

// The five cards reported as overflowing at 900x600. The offsets in the report fit a card squeezed to almost nothing, so the width is checked too: an overflow check alone passes on a hidden card.
const CARDS = ['flight-comparison', 'budget-calculator', 'bot-files-dashboard', 'feedback-form', 'sales-bar-chart']

test('cards have room at 900x600, with the side panel closed, open, and under the chat', async ({ page, env, size }) => {
  test.skip(size.width > 900, 'about the small window')
  test.setTimeout(120_000)
  const settings = await api(env, 'GET', '/api/settings')
  await api(env, 'PUT', '/api/settings', { ...settings, loop: { ...settings.loop, toolSearch: 'off' } }) // the scripted model calls ui_render without a search step
  const bot = await api(env, 'POST', '/api/agents', { name: 'Card Bot' })
  await api(env, 'PATCH', `/api/agents/${bot.id}`, { plugins: [...new Set([...(bot.plugins ?? []), 'genui'])] })
  await page.reload()
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const { box } = shownChat(page)
  await expect(box).toHaveAttribute('placeholder', /^Message Card Bot/)
  const cards = page.locator(`${SHOWN_CHAT} .gu-card-chat:not([aria-busy])`), stage = page.locator('.chat-stage')
  for (const [i, id] of CARDS.entries()) {
    await box.fill(GOLDEN.find((c) => c.id === id)!.prompt)
    await box.press('Enter')
    await expect(cards).toHaveCount(i + 1, { timeout: 30_000 })
    await expect(cards.last().locator('.genui:not([data-streaming])')).toBeVisible()
  }
  /** What is wrong with each card body: too narrow to read, or wider inside than out. */
  const wrong = () => cards.locator('.gu-card-body').evaluateAll((els) => els.flatMap((e, i) => (e.clientWidth < 300 || e.scrollWidth - e.clientWidth > 1 ? [`card ${i}: ${e.scrollWidth}px of content in ${e.clientWidth}px`] : [])))
  const allFit = async (when: string) => {
    await expect(cards).toHaveCount(CARDS.length)
    for (let i = 0; i < CARDS.length; i++) await cards.nth(i).scrollIntoViewIfNeeded() // a card draws when it comes near the screen
    await expect.poll(wrong, { message: `every card fits, ${when}` }).toEqual([])
  }
  try {
    await expect(stage).toHaveAttribute('data-stage', 'off')
    await allFit('panel closed')

    await cards.last().getByRole('button', { name: 'Open in panel' }).click()
    await expect(stage).toHaveAttribute('data-stage', 'on')
    await expect(page.locator('.cs-chat')).toBeHidden() // no room for both: the chat makes way, it is not squeezed to a sliver
    await expect.poll(() => page.locator('aside.stage .genui').evaluateAll((els) => els.map((e) => e.clientWidth > 300 && e.scrollWidth - e.clientWidth <= 1)), { message: 'the card fits the panel' }).toEqual([true])

    await page.keyboard.press('ControlOrMeta+i') // the chat slides over the panel
    await expect(page.locator('.cs-chat')).toBeVisible()
    await allFit('chat over the panel')

    await page.keyboard.press('ControlOrMeta+u') // chat only
    await expect(stage).toHaveAttribute('data-stage', 'off')
    await setMainSize(env.app, page, 390, 800) // these five are also the ones genui.spec.ts narrows to 390px
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(390)
    await allFit('390px window')
  } finally {
    await setMainSize(env.app, page, size.width, size.height)
    await api(env, 'PUT', '/api/settings', { ...await api(env, 'GET', '/api/settings'), loop: settings.loop })
  }
})
