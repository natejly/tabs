import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

const SIX = ['claude-code', 'codex-cli', 'grok-cli', 'cursor-cli', 'acp-engine', 'code-mcp']

// The template chips keep their list; Coding is last (order only). First in the file: it needs the main window, and the next test leaves Settings open.
test('the New Bot template picker lists Coding last', async ({ page }, info) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('New bot')
  await page.getByRole('option', { name: /^New bot\b/ }).first().click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  const chips = dlg.locator('button.chip')
  await expect(chips.last()).toHaveText('Coding')
  expect(await chips.count()).toBeGreaterThan(1)
  await dlg.screenshot({ path: info.outputPath(`templates-${info.project.name}.png`) })
  await page.keyboard.press('Escape')
})

// GP-2: a new Bot starts general. The six coding plugins are opt-in; stored Bots and the Coding template keep them.
test('a new Bot has no coding plugin, Apps says Off for new Bots, the Coding template still has it', async ({ page, env }, info) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const fresh = await call('POST', '/api/agents', { name: 'General', instructions: 'x' })
  for (const id of SIX) expect(fresh.plugins).not.toContain(id)
  expect(fresh.plugins).toContain('memory')
  const coding = await call('POST', '/api/agents', { name: 'Coder', instructions: 'x', plugins: ['memory', 'web', 'files', 'code', 'claude-code'] })
  expect(coding.plugins).toContain('claude-code')

  const rows = (await call('GET', '/api/apps')) as { id: string; defaultOn?: boolean }[]
  expect(rows.find((r) => r.id === 'claude-code')?.defaultOn).toBe(false)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page)
  await openSettingsPage(page, 'Connections')
  const card = page.locator('.app-card').filter({ has: page.locator('strong', { hasText: /^Claude Code$/ }) })
  await expect(card.locator('.badge', { hasText: 'Off for new Bots' })).toBeVisible({ timeout: 30_000 })
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath(`connections-${info.project.name}.png`) })

  // The badge row under Increase Contrast and under Reduce Transparency (emulated media features in this test window only).
  const cdp = await page.context().newCDPSession(page)
  const emulate = (name: string, value: string) => cdp.send('Emulation.setEmulatedMedia', { features: [{ name, value }] })
  for (const [tag, feature, value] of [['contrast', 'prefers-contrast', 'more'], ['transparency', 'prefers-reduced-transparency', 'reduce']] as const) {
    await emulate(feature, value)
    expect(await page.evaluate((q) => window.matchMedia(q).matches, `(${feature}: ${value})`)).toBe(true)
    await expect(card.locator('.badge', { hasText: 'Off for new Bots' })).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`connections-${tag}-${info.project.name}.png`) })
    await emulate(feature, 'no-preference')
  }
})
