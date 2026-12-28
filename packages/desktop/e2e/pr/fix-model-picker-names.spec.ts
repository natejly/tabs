import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, SHOWN_CHAT, test } from '../fixtures'
import { openSessions, setLayout } from '../stage'
import { stub } from '../codeSessionStub'

/** Every model picker (chat, coding session, start box) shows whole model names, and choosing the default keeps the button and says which model it is. */
const SHOTS = process.env.BH_SHOTS ?? '/tmp/fix-model-picker-names'
// What Claude Code's own list says: the Default row names its model in `resolvedModel` and the description.
const CLAUDE = [
  { id: 'default', label: 'Default (recommended)', description: 'Opus 5.6 · For complex work and everyday tasks', resolved: 'claude-opus-5-6', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'opus', label: 'Opus 5.6', description: 'For complex work and everyday tasks', resolved: 'claude-opus-5-6' }, { id: 'fable', label: 'Fable 5.2', description: 'For your toughest challenges' }, { id: 'sonnet', label: 'Sonnet 5.6', description: 'Most efficient for simpler tasks' },
  { id: 'haiku', label: 'Haiku 5.5', description: 'Fastest for quick answers' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5' },
]
const GPT = [{ id: 'gpt-5.1-codex-max', label: 'gpt-5.1-codex-max', isDefault: true }, { id: 'gpt-5.1-codex-mini', label: 'gpt-5.1-codex-mini' }]
const plan = (id: string, label: string, group: 'latest' | 'older' = 'latest') => ({ id: `claude-cli:${id}`, label: `Claude ${label}`, group, pays: 'plan' })
const PROVIDERS = [
  { id: 'claude-cli', name: 'Claude plan', connected: true, source: null, models: [plan('claude-opus-5-6', 'Opus 5.6'), plan('claude-fable-5-2', 'Fable 5.2'), plan('claude-sonnet-5-6', 'Sonnet 5.6'), plan('claude-haiku-5-5', 'Haiku 5.5'), plan('claude-opus-5-5', 'Opus 5.5', 'older')] },
  { id: 'fireworks', name: 'Fireworks', connected: true, source: 'env', models: [{ id: 'fireworks:accounts/fireworks/models/qwen3-coder-480b-a35b-instruct', label: 'Qwen3 Coder 480B A35B Instruct', pays: 'key' }, { id: 'fireworks:accounts/fireworks/models/deepseek-v3p2', label: 'DeepSeek V3.2', pays: 'key' }] },
]
const caps = PROVIDERS.flatMap((p) => p.models).map((m) => ({ model: m.id, vision: true, visionKnown: true, tools: true, documents: true, reasoning: true, contextWindow: 1_000_000, from: { vision: 'provider', tools: 'provider', contextWindow: 'provider' } }))

/** Nothing of a row's name is cut off, and it stands on one line. */
const whole = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.map((el) => { const lh = parseFloat(getComputedStyle(el).lineHeight) || 18; return { text: (el as HTMLElement).innerText, cut: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1, lines: Math.round(el.getBoundingClientRect().height / lh) } }))

test('chat: names are whole, and the button stays when the Bot\'s own model is picked', async ({ page, env, size }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.route(/\/api\/providers(\?.*)?$/, (r) => r.fulfill({ json: PROVIDERS }))
  await page.route(/\/api\/providers\/caps$/, (r) => r.fulfill({ json: caps }))
  await page.route(/\/api\/providers\/caps\?/, (r) => r.fulfill({ json: caps[0] }))
  let model: string | null = null // the test server has no Claude plan, so it would refuse the picks
  await page.route(/\/api\/agents\/[^/]+\/chatprefs$/, (r) => {
    if (r.request().method() !== 'GET') model = (r.request().postDataJSON() as { model: string | null }).model
    return r.fulfill({ json: { botModel: 'claude-cli:claude-opus-5-6', botEffort: 'medium', ...(model ? { model } : {}) } })
  })
  const controls = async (composerControls: 'simple' | 'full') => {
    const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const cur = await (await fetch(`${env.url}/api/settings`, { headers })).json() as object
    const r = await fetch(`${env.url}/api/settings`, { method: 'PUT', headers, body: JSON.stringify({ ...cur, composerControls }) })
    expect(r.ok, 'the message box setting is saved').toBe(true)
  }
  await controls('simple')
  try {
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    const box = page.locator(`${SHOWN_CHAT} .composer-meta`)
    const chip = box.getByRole('button', { name: /^Model:/ })
    const pop = page.getByRole('dialog', { name: 'Choose a model' })
    await expect(chip).toHaveCount(0) // the simple message box: the model is in the + menu until it is picked
    await page.locator(`${SHOWN_CHAT} form`).getByRole('button', { name: 'Attach files, mode and model' }).click()
    await page.getByRole('menuitem', { name: /^Model/ }).click()
    await pop.waitFor()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${SHOTS}/chat-claude-${size.width}.png` })
    await pop.getByRole('button', { name: 'Your Fireworks key' }).click()
    await page.screenshot({ path: `${SHOTS}/chat-long-${size.width}.png` })
    for (const n of await whole(page, '.mp-card .mp-opt-name')) expect.soft(n, n.text).toMatchObject({ cut: false })
    await pop.getByRole('button', { name: 'Claude plan' }).click()
    for (const n of await whole(page, '.mp-card .mp-opt-name')) expect.soft(n, n.text).toMatchObject({ cut: false, lines: 1 })
    await pop.getByRole('option', { name: /Sonnet 5\.6/ }).click()
    await expect(chip).toContainText('Sonnet 5.6')
    await chip.click()
    await pop.getByRole('option', { name: /Opus 5\.6/ }).click()
    await expect(pop).toBeHidden()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${SHOTS}/chat-default-${size.width}.png` })
    await expect(chip).toContainText('Opus 5.6')
    await chip.click()
    await pop.getByRole('option', { name: /Fable 5\.2/ }).click()
    await expect(chip).toContainText('Fable 5.2')
    await chip.click()
    await pop.getByRole('button', { name: 'Reset to Bot default' }).click()
    await expect(chip).toContainText('Opus 5.6')
  } finally { await controls('full') }
})

test('coding session: Default says which model it is, on the row and on the chip', async ({ page, env, size }, info) => {
  test.skip(size.width < 1000, 'the sessions panel sits under the chat at this width; the picker is the same')
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.addInitScript(({ CLAUDE, GPT }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } })
    let model = 'sonnet'
    ;(window as unknown as { __model(m: string): void }).__model = (m) => { model = m }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href), p = u.pathname
      if (p === '/api/claude-code/sessions/s1/model') { model = JSON.parse(String(init?.body ?? '{}')).model ?? model; return json({ applied: 'now', model }) }
      if (p === '/api/claude-code/sessions/s1/caps') return json({ models: CLAUDE, from: 'session', at: Date.now() })
      if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: CLAUDE, enforcesAsk: true }] })
      if (p === '/api/claude-code/start-engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', models: CLAUDE }, { id: 'codex', label: 'Codex', ready: true, decides: false, defaultWorkspace: 'current', models: GPT }] })
      const r = await orig(input, init)
      if (p === '/api/claude-code/sessions/s1' || p === '/api/claude-code/sessions') { const d = await r.clone().json(); const fix = (s: object) => ({ ...s, model, live: true, turns: 0 }); return json(Array.isArray(d) ? d.map(fix) : fix(d)) }
      return r
    }
  }, { CLAUDE, GPT })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('ncs').getByRole('button', { name: /^Model:/ }).click()
  await page.getByRole('dialog', { name: 'Choose the model' }).waitFor()
  await page.screenshot({ path: `${SHOTS}/start-${size.width}.png` })
  for (const n of await whole(page, '.ncs-sheet .mp-opt-name')) expect.soft(n, n.text).toMatchObject({ cut: false, lines: 1 })
  await page.keyboard.press('Escape')
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await setLayout(page, 'full')
  const chip = tab.getByTestId('ct-model')
  await expect(chip).toContainText('Sonnet 5.6')
  await chip.click()
  await page.getByRole('menuitem', { name: /^Model/ }).click()
  const pick = page.getByRole('dialog', { name: 'Choose the model' })
  await pick.waitFor()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${SHOTS}/session-${size.width}.png` })
  await pick.getByRole('option', { name: /Fable 5\.2/ }).hover()
  await page.screenshot({ path: `${SHOTS}/session-hover-${size.width}.png` })
  for (const n of await whole(page, '.ct-picker .ui-menu-label')) expect.soft(n, n.text).toMatchObject({ cut: false })
  await pick.getByRole('option', { name: /Default/ }).click()
  await page.waitForTimeout(2300) // the "Applied" note
  await page.screenshot({ path: `${SHOTS}/session-default-${size.width}.png` })
  await expect(chip).toContainText('Opus 5.6')
  await page.evaluate(() => { (window as unknown as { __model(m: string): void }).__model('claude-opus-5-6') }) // the next turn began: the session says the exact id
  await expect(chip).toHaveAttribute('aria-label', /claude-opus-5-6/, { timeout: 20_000 })
  await expect(chip).toContainText('Opus 5.6')
  await chip.click()
  await page.getByRole('menuitem', { name: /^Model/ }).click()
  await expect(pick.locator('[role="option"][aria-selected="true"]')).toHaveText(/^Opus 5\.6/) // and the list still marks it
})
