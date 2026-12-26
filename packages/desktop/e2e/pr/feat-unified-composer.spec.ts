import type { Locator, Page } from '@playwright/test'
import { expect, test, deleteBotsItCreates, SHOWN_CHAT } from '../fixtures'
import { openSessions } from '../stage'

// The Bot chat composer and the coding session composer share one box (ComposerShell): no border at rest (the coding tabs, drawn like T3 Code, give theirs the theme's hairline), an accent border while a file is dragged over, the same bottom-row order and the same metrics.
deleteBotsItCreates()
// The worker can still be polling the previous synthetic session during page setup.

const stubRunning = (page: Page, agentId: string, sessionId: string, withContext: boolean) => page.addInitScript(({ agentId, sessionId, withContext }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const state = 'running', running = true
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Survey map', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-5-5', effort: 'high', branch: 'survey-map-app-with-a-long-branch-name', state, live: true, step: 'Running grep', phase: running ? 'running' : 'no_changes', files: [], costUsd: 0.34, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ...(withContext ? { context: { pct: 42.4, tokens: 84_000, max: 200_000 } } : {}), createdAt: now - 200_000, ...(running ? { startedAt: now - 20_000 } : {}) }
  const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state, live: true, phase: session.phase, files: [], filesCount: 0, costUsd: 0.34, turns: 2, startedAt: now - 200_000 }
  const w = window as unknown as { __modelPosts: unknown[] }
  w.__modelPosts = []
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json(u.searchParams.get('after') === '0' ? Array.from({ length: 60 }, (_, i) => ({ seq: i + 1, at: now - 5000 + i, kind: 'text', text: `Looking at the scheduler now, step ${i + 1}. It reads a few more files before it decides.` })) : [])
    if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }, { id: 'claude-haiku-4-5', label: 'Haiku 4.5' }] }] })
    if (p === '/api/claude-code/sessions/s1/model') { w.__modelPosts.push(JSON.parse(String(init?.body ?? '{}'))); return json({ applied: 'now' }) }
    if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Nate’s MacBook Pro', cwd: '/repo', editors: [{ id: 'cursor', label: 'Cursor' }, { id: 'vscode', label: 'VS Code' }], live: false, forge: 'github', folderGone: false, branch: session.branch, changes: { add: 31, del: 32, files: 2, base: 'origin/main' } })
    if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [{ port: 24289, pid: 100, process: 'python3.13' }] })
    if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
    if (p === '/api/claude-code/sessions/s1/branches') return json({ current: session.branch, branches: ['main', session.branch] })
    if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
    if (p === '/api/claude-code/sessions/s1/shells') return json([])
    if (p === '/api/claude-code/sessions/s1/git') return json({ branch: session.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
    if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [] })
    if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'No checkpoints.' })
    return orig(input, init)
  }
}, { agentId, sessionId, withContext })

const dragFile = (box: Locator) => box.evaluate((el) => {
  const dt = new DataTransfer()
  dt.items.add(new File(['x'], 'a.txt', { type: 'text/plain' }))
  el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
})
const dragEnd = (box: Locator) => box.evaluate((el) => el.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null } as DragEventInit)))
const look = (box: Locator) => box.evaluate((el) => {
  const c = getComputedStyle(el), t = getComputedStyle(el.querySelector('textarea')!)
  return { border: c.borderTopColor, width: c.borderTopWidth, radius: c.borderTopLeftRadius, padding: `${c.paddingTop} ${c.paddingRight} ${c.paddingBottom} ${c.paddingLeft}`, font: t.fontSize, line: t.lineHeight, bg: c.backgroundColor }
})
const circle = async (b: Locator, what: string) => {
  const m = await b.evaluate((el) => { const r = el.getBoundingClientRect(), i = el.querySelector('svg')!.getBoundingClientRect(); return { w: r.width, h: r.height, radius: getComputedStyle(el).borderTopLeftRadius, dx: Math.abs(r.x + r.width / 2 - (i.x + i.width / 2)), dy: Math.abs(r.y + r.height / 2 - (i.y + i.height / 2)) } })
  expect(m.w, `${what}: width === height`).toBe(m.h)
  expect(m.radius, `${what}: border-radius 50%`).toMatch(/^(50%|15px)$/) // computed 50% reads back as a percent or as half the side
  expect(m.dx, `${what}: icon centred x`).toBeLessThan(1); expect(m.dy, `${what}: icon centred y`).toBeLessThan(1)
}
/** Exactly one provider logo in the model button, before the name, ~14px, vertically centred with it, of the maker the name says. */
const logo = async (btn: Locator, name: string, maker: 'claude' | 'openai', what: string) => {
  const l = btn.locator('[data-testid^="provider-logo-"]')
  await expect(l, `${what}: one provider logo`).toHaveCount(1)
  await expect(l, `${what}: logo is the ${maker} one`).toHaveAttribute('data-testid', `provider-logo-${maker}`)
  expect(await btn.locator('svg').count(), `${what}: no other glyph`).toBe(1)
  const m = await btn.evaluate((el, n) => {
    const svg = el.querySelector('[data-testid^="provider-logo-"]')!.getBoundingClientRect()
    const txt = [...el.querySelectorAll('.mp-name, .truncate')].find((x) => x.textContent?.trim() === n)!.getBoundingClientRect()
    return { w: svg.width, h: svg.height, before: svg.right <= txt.left + 0.5, dy: Math.abs(svg.y + svg.height / 2 - (txt.y + txt.height / 2)) }
  }, name)
  expect([m.w, m.h], `${what}: ~14px`).toEqual([14, 14])
  expect(m.before, `${what}: before the name`).toBe(true)
  expect(m.dy, `${what}: vertically centred on the name`).toBeLessThan(2)
}
const makerOfName = (n: string) => (/gpt|codex|^o\d/i.test(n) ? 'openai' : 'claude') as 'claude' | 'openai'
const ORDER = async (box: Locator, names: (string | RegExp)[]) => {
  const xs: number[] = []
  for (const n of names) { const b = box.getByRole('button', { name: n }).first(); await expect(b).toBeVisible(); xs.push((await b.boundingBox())!.x) }
  expect(xs, 'bottom-row order').toEqual([...xs].sort((a, b) => a - b))
}

async function openCoding(page: Page, env: { url: string; token: string; throwaway: string }, withContext = true) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stubRunning(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId, withContext)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  if (await page.locator('.chat-stage[data-narrow]').count()) await page.keyboard.press('ControlOrMeta+o')
  await expect(page.locator('.cs-chat.over')).toHaveCount(0)
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const toggle = page.getByTestId('ct-details-toggle')
  await expect(toggle).toBeVisible()
  await expect(page.locator('.ct-head .ct-actions button')).toHaveCount(3) // terminal, details, add to the panel; the title and switcher sit left of them
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
  await expect(page.getByTestId('code-details').getByTestId('ct-view-files')).toBeVisible()
  const panel = page.getByTestId('code-details')
  await expect(panel.locator('.open-in-editor')).toHaveCount(0)
  await expect(panel.getByTestId('dp-servers')).toBeVisible()
  const order = await panel.locator('[data-testid="dp-changes"], [data-testid="dp-servers"], [data-testid="dp-fork"]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-testid')))
  expect(order).toEqual(['dp-changes', 'dp-servers', 'dp-fork'])
  if (process.env.UC_SHOTS) await page.screenshot({ path: process.env.UC_SHOTS + '/sidebar-' + (await page.evaluate(() => window.innerWidth)) + '.png' })
  await toggle.click()
  await expect(page.getByTestId('code-details')).toHaveCount(0)
  return page.getByTestId('ct-composer')
}

test('both composers: quiet at rest, accent border on file drag, same row order and metrics', { annotation: { type: 'allow-console-error', description: 'status of 404' } }, async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const shots = process.env.UC_SHOTS
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}-${info.project.name}.png` }) }
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const bot = page.locator(`${SHOWN_CHAT} form.composer`)
  await expect(bot).toBeVisible()
  const long = 'a long message that wraps over several lines of the composer so its height grows. '.repeat(6)
  await bot.getByLabel('Message', { exact: true }).fill(long)
  await shot('bot-typing')
  await bot.getByLabel('Message', { exact: true }).fill('')
  await shot('bot-idle')
  await bot.getByLabel('Message', { exact: true }).blur()
  const botIdle = await look(bot)
  const botH = (await bot.boundingBox())!.height
  const ph = await bot.getByLabel('Message', { exact: true }).getAttribute('placeholder')
  expect(ph, 'bot placeholder: Message <name>, no ellipsis').toMatch(/^Message [^.…]+$/)
  await circle(bot.locator('.cshell-send'), 'bot send')
  await expect(bot.locator('.mp-effort svg')).toHaveCount(0) // no effort glyph
  await expect(bot.locator('.cshell-model')).toBeEnabled()
  const botName = (await bot.locator('.mp-name').innerText()).trim()
  await logo(bot.locator('.cshell-model'), botName, makerOfName(botName), 'bot')
  expect(botIdle.border, 'bot: transparent border at rest').toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
  await dragFile(bot)
  await expect(bot).toHaveClass(/dragging/)
  await expect.poll(async () => (await look(bot)).border, { message: 'bot: accent border while dragging' }).not.toMatch(/rgba\(0, 0, 0, 0\)/)
  await shot('bot-dragging')
  await dragEnd(bot)
  await bot.getByLabel('Message', { exact: true }).fill('hi')
  await ORDER(bot, [/^Attach/, /^Mode:/, /^Model:/, /^Send/])
  const botBar = await bot.locator('.cshell-bar').boundingBox()
  const attach = await bot.getByRole('button', { name: /^Attach/ }).boundingBox()
  const send = await bot.getByRole('button', { name: /^Send/ }).boundingBox()
  expect(attach!.x - botBar!.x, '+ sits at the left edge of the row').toBeLessThan(4)
  expect(botBar!.x + botBar!.width - (send!.x + send!.width), 'send sits at the right edge').toBeLessThan(4)

  const sizes = (b: Locator) => b.locator('.cshell-bar').evaluate((el) => [...el.querySelectorAll('button')].map((x) => { const c = getComputedStyle(x); return `${x.className.match(/cshell-(icon|txt|send)/)?.[0]}:${c.fontSize}:${c.height}` }).filter((x) => !x.startsWith('undefined')))
  const bs = await sizes(bot)
  const botModel = (await bot.locator('.mp-name').innerText()).trim()
  const botDial = { btn: (await bot.locator('.ctx-btn').boundingBox())!, ring: (await bot.locator('.ctx-ring').boundingBox())! } // measured now: a narrow window hides the Bot chat behind the coding tab
  const code = await openCoding(page, env)
  await expect(code).toBeVisible()
  await code.getByRole('textbox').fill(long)
  await shot('code-typing')
  await code.getByRole('textbox').fill('')
  await shot('code-idle')
  await code.getByRole('textbox').blur()
  const codeIdle = await look(code)
  const codeH = (await code.boundingBox())!.height
  expect(await code.getByRole('textbox').getAttribute('placeholder'), 'coding placeholder names the engine, no ellipsis').toMatch(/^Message Claude Code: Enter queues, .*Esc interrupts$/)
  const codeModel = (await code.getByTestId('ct-model').locator('.truncate').first().innerText()).trim()
  expect(codeModel, 'coding session keeps its own model').toMatch(/Opus/i)
  expect(`${botModel}|${codeModel}`, 'no raw model id').not.toMatch(/claude-|openai:/)
  await circle(code.getByTestId('ct-stop'), 'coding stop')
  expect(Math.abs(codeH - botH), `empty heights equal (bot ${botH}, coding ${codeH})`).toBeLessThanOrEqual(1)
  await logo(code.getByTestId('ct-model'), codeModel, 'claude', 'coding')
  const edge = await code.evaluate((el, token) => { const p = document.createElement('span'); p.style.color = `var(${token})`; el.append(p); const c = getComputedStyle(p).color; p.remove(); return c }, info.project.name.includes('light') ? '--border-strong' : '--border') // on white the box is lifted by the stronger edge
  expect(codeIdle.border, 'coding: only the hairline at rest').toBe(edge)
  await code.evaluate((el) => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.txt')); el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })) })
  await expect(code).toHaveClass(/dragging/)
  await expect.poll(async () => (await look(code)).border, { message: 'coding: accent border while dragging' }).not.toBe(edge)
  await shot('code-dragging')
  await code.evaluate((el) => el.dispatchEvent(new DragEvent('dragleave', { bubbles: true })))
  await expect(code.getByTestId('ct-stop')).toBeVisible() // running and empty: Stop takes the send button's place
  await code.getByRole('textbox').fill('hi')
  await expect(code.getByTestId('ct-stop')).toHaveCount(0)
  await circle(code.locator('.ct-send'), 'coding send')
  await ORDER(code, [/^Attach files/, /^Permission:/, /^Model and effort/, /^Context \d+% full/, /^Send/])
  // The coding session has usage: the same dial as the Bot's, right of the model, with the percent and tokens on hover.
  const dial = code.locator('.ctx-btn')
  await expect(dial).toHaveCount(1)
  await dial.hover()
  await expect(code.getByRole('dialog', { name: 'Context breakdown' })).toContainText('84,000 / 200,000 tokens') // the same hover breakdown as the Bot's
  await code.getByRole('textbox').hover({ position: { x: 6, y: 6 } })
  await expect(code.getByRole('dialog', { name: 'Context breakdown' })).toHaveCount(0)
  await expect(dial.locator('.ctx-ring')).toHaveCSS('--pct', '42%')
  const cd = await dial.boundingBox()
  expect([cd!.width, cd!.height], 'coding dial is the Bot ring size').toEqual([botDial.btn.width, botDial.btn.height])
  expect((await dial.locator('.ctx-ring').boundingBox())!.width, 'same ring').toBe(botDial.ring.width)
  await shot('code-dial')
  const codeBar = await code.locator('.cshell-bar').boundingBox()
  const send2 = await code.locator('.ct-send').boundingBox()
  expect(codeBar!.x + codeBar!.width - (send2!.x + send2!.width), 'send sits at the right edge').toBeLessThan(4)

  for (const k of ['width', 'padding', 'font', 'line'] as const) expect(codeIdle[k], `same ${k}`).toBe(botIdle[k])
  expect(codeIdle.radius, 'the coding box is T3 Code’s card').toBe('16px')
  const cs = await sizes(code)
  for (const kind of ['cshell-icon', 'cshell-txt', 'cshell-send']) expect(new Set(cs.filter((x) => x.startsWith(kind))), kind).toEqual(new Set(bs.filter((x) => x.startsWith(kind))))
})

test('coding composer: no context dial when the session has no usage yet', { annotation: { type: 'allow-console-error', description: 'status of 404' } }, async ({ page, env }, info) => {
  test.setTimeout(120_000)
  await page.locator('.rail').waitFor()
  const code = await openCoding(page, env, false)
  await expect(code).toBeVisible()
  await expect(code.getByTestId('ct-model')).toBeVisible()
  // Simulate a split pane without changing the desktop window size.
  await page.addStyleTag({ content: '.ct-frame { max-width: 590px; }' })
  await expect(page.locator('.ct-frame')).toHaveCSS('width', '590px')
  await page.getByTestId('ct-details-toggle').click()
  await expect(page.locator('.dp-scrim')).toBeVisible()
  await expect(page.getByTestId('ct-view-files')).toBeVisible()
  await expect(code.getByRole('textbox')).toBeEditable()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('code-details')).toHaveCount(0)
  await expect(code.locator('.ctx-btn, .ctx-ring')).toHaveCount(0) // unknown is hidden, not 0%
})

test('coding transcript: Jump to latest shows when scrolled up and returns to the bottom', { annotation: { type: 'allow-console-error', description: 'status of 404' } }, async ({ page, env }, info) => {
  test.setTimeout(120_000)
  await page.locator('.rail').waitFor()
  const code = await openCoding(page, env)
  await expect(code).toBeVisible()
  const sc = page.locator('.ct-scroll')
  const jump = page.getByRole('button', { name: 'Jump to latest' })
  await expect.poll(() => sc.evaluate((e) => e.scrollHeight > e.clientHeight + 200)).toBe(true) // the transcript is long
  await expect.poll(() => sc.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(20)
  await expect(jump).toHaveCount(0) // at the bottom: hidden
  await sc.evaluate((e) => { e.scrollTop = 0 })
  await expect(jump).toBeVisible()
  const [jb, cb] = [await jump.boundingBox(), await code.boundingBox()]
  expect(Math.abs(jb!.x + jb!.width / 2 - (cb!.x + cb!.width / 2)), 'centred over the composer').toBeLessThan(8)
  expect(cb!.y - (jb!.y + jb!.height), 'just above the composer').toBeLessThan(40)
  await jump.click()
  await expect.poll(() => sc.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight), { timeout: 5000 }).toBeLessThan(20)
  await expect(jump).toHaveCount(0)
})
