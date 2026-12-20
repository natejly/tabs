import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, SHOWN_CHAT } from '../fixtures'

// Tool calls read like Claude Code / Codex CLI lines: faint one-line text, no cards, no where chips. Transcript is stubbed (server untouched); Dev mode shows tool cards.
// TOOL_ROWS_SHOT=before|after saves a screenshot of the opened group (large window only) under e2e/artifacts/tool-rows-faint-text/.
const SHOT = process.env.TOOL_ROWS_SHOT
const OUT = join(dirname(fileURLToPath(import.meta.url)), '../artifacts/tool-rows-faint-text')
type Entry = { seq: number; updatedSeq: number; entryId: string; agentId: string; sessionId: string; createdAt: number; body: unknown }
const call = (i: number, name: string, input: unknown, status: 'done' | 'error' = 'done', output = 'ok') => ({ kind: 'tool_call', toolUseId: `tu${i}`, name, input, status, output, startedAt: Date.now() - 2400, endedAt: Date.now() - 1000 })

test('tool rows and the group toggle are borderless faint lines, no where labels, no overflow', async ({ page, env, size, theme }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const at = Date.now()
  const bodies: unknown[] = [
    { kind: 'user_message', text: 'do some things', initiator: 'user' },
    call(1, 'host_shell', { command: 'ls -la /var/log/some/very/long/path/that/keeps/going/and/going/forever/and/ever', description: 'List the log folder', device: 'sliger-ubuntu' }),
    call(2, 'host_shell', { command: 'uname -a' }),
    call(3, 'host_read_file', { path: '/etc/hosts' }),
    call(4, 'box_shell', { command: 'echo hi' }),
    call(5, 'box_read_file', { path: '/work/notes.txt' }),
    call(6, 'host_session_start', { name: 'dev', command: 'pnpm dev' }),
    call(7, 'host_shell', { command: 'false', description: 'Run the failing check', device: 'sliger-ubuntu' }, 'error', 'exit 1'),
    { kind: 'assistant_text', text: 'Done.', streaming: false },
  ]
  const entries: Entry[] = bodies.map((body, i) => ({ seq: i + 1, updatedSeq: i + 1, entryId: `tr${i}`, agentId: env.throwaway, sessionId, createdAt: at + i, body }))
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.addInitScript(({ id, entries }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: env.throwaway, entries })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()

  const group = page.locator('.tool-group').first()
  const head = group.locator('.tool-group-head')
  await head.click()
  await expect(group.locator('.tool-head')).toHaveCount(7)
  await page.mouse.move(0, 0)
  await page.waitForTimeout(500) // row stagger
  const rows = group.locator('.tool-head')
  await rows.nth(6).click() // the failed row opens: expanded details are plain too
  await page.waitForTimeout(400)
  if (SHOT && size.width >= 1600) { mkdirSync(OUT, { recursive: true }); await page.locator(`${SHOWN_CHAT}:visible`).first().screenshot({ path: join(OUT, `${SHOT}-${theme}.png`) }) }

  const flat = (el: Element) => { const s = getComputedStyle(el); return { border: s.borderTopWidth + ' ' + s.borderTopStyle, bg: s.backgroundColor, radius: s.borderTopLeftRadius } }
  const isFlat = (f: { border: string; bg: string }) => f.border.startsWith('0px') || f.border.endsWith('none')
  const headLook = await head.evaluate(flat)
  expect(isFlat(headLook), `group head border ${headLook.border}`).toBe(true)
  expect(headLook.bg).toBe('rgba(0, 0, 0, 0)')
  for (let i = 0; i < 7; i++) {
    const l = await rows.nth(i).evaluate(flat)
    expect(isFlat(l), `row ${i} border ${l.border}`).toBe(true)
    expect(l.bg, `row ${i} bg`).toBe('rgba(0, 0, 0, 0)')
    const rowEl = await group.locator('.tool-row').nth(i).evaluate(flat) // the open row too
    expect(isFlat(rowEl), `row ${i} wrapper border`).toBe(true)
    expect(rowEl.bg, `row ${i} wrapper bg`).toBe('rgba(0, 0, 0, 0)')
    const over = await rows.nth(i).evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, h: e.getBoundingClientRect().height }))
    expect(over.sw, `row ${i} overflows`).toBeLessThanOrEqual(over.cw + 1)
    expect(over.h, `row ${i} wraps to a second line`).toBeLessThan(34)
  }
  const pres = await group.locator('.tool-body pre').first().evaluate(flat)
  expect(isFlat(pres), 'details block has no border').toBe(true)

  const text = await page.locator(`${SHOWN_CHAT} .transcript`).first().innerText()
  expect(text).not.toContain('A paired computer')
  expect(text).not.toContain('Your computer')
  expect(text).not.toContain("(Bot's computer)")
  expect(text).not.toContain('(your computer)')
  await expect(rows.nth(0).locator('.tool-label')).toHaveText('List the log folder')
  const where = rows.nth(0).getByText('on sliger-ubuntu')
  await expect(where).toBeVisible()
  expect(await where.evaluate((e) => e.classList.contains('badge'))).toBe(false)
  await expect(group.locator('.badge')).toHaveCount(0)
  const full = (l: typeof rows) => l.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)
  if (size.width >= 1600) { // the description and "on <device>" win over a long command
    expect(await full(rows.nth(0).locator('.tool-label')), 'description is not truncated').toBe(true)
    expect(await full(rows.nth(0).locator('.tool-where')), 'on <device> is not truncated').toBe(true)
  }
  for (const i of [0, 3, 4, 6]) { // "on X" sits right after the command, not floating mid-row
    const gap = await rows.nth(i).evaluate((e) => e.querySelector('.tool-where')!.getBoundingClientRect().left - e.querySelector('.tool-preview')!.getBoundingClientRect().right)
    expect(gap, `row ${i}: gap between the command and "on X"`).toBeLessThan(24)
  }
  const failed = await head.locator('.tool-group-failed').evaluate((e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, border: s.borderTopWidth, pad: s.paddingLeft, color: s.color } })
  expect(failed.bg).toBe('rgba(0, 0, 0, 0)'); expect(failed.border).toBe('0px'); expect(failed.pad).toBe('0px')
  await expect(rows.nth(1).locator('.tool-label')).toHaveText('Ran')
  await expect(rows.nth(4).locator('.tool-label')).toHaveText('Read')

  // errors stay visible: the failed row's text is not the muted grey of the others
  const colors = await rows.evaluateAll((els) => els.map((e) => getComputedStyle(e).color))
  expect(colors[6]).not.toBe(colors[0])
  await expect(rows.nth(6).locator('.glyph.bad')).toBeVisible()
})
