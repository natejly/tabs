// A canvas or page rendered in place in a chat (Bot transcript, coding session) runs the full column width with no inset around its frame.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, showChat } from '../stage'

type Env = { url: string; token: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const sendNow = async (msg: Locator) => {
  await msg.press('ControlOrMeta+Enter')
  if (await msg.page().getByTestId('ct-send-now').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await msg.press('ControlOrMeta+Enter')
}
const tag = process.env.SHOT_TAG ?? 'after'

/** The card against the column it sits in (the scroller minus its own side padding), and the frame against the card. */
async function measure(card: Locator) {
  return card.evaluate((c) => {
    // The column: a coding session's lane, or a Bot item (the direct child of the transcript column, which carries the column cap).
    let col: HTMLElement | null = c.closest<HTMLElement>('.ct-lane')
    if (!col) { col = c.parentElement; while (col && !col.parentElement?.classList.contains('transcript-col')) col = col.parentElement }
    const cr = c.getBoundingClientRect(), fr = c.querySelector('iframe')!.getBoundingClientRect()
    return { colW: col!.getBoundingClientRect().width, cardW: cr.width, insetL: fr.left - cr.left, insetR: cr.right - fr.right, frameW: fr.width }
  })
}
const flush = (m: Awaited<ReturnType<typeof measure>>) => {
  console.log('measure', JSON.stringify(m))
  expect(m.insetL, 'frame sits at the card edge (its hairline border only)').toBeLessThanOrEqual(2)
  expect(m.insetR).toBeLessThanOrEqual(2)
  expect(m.cardW, 'card spans the transcript column').toBeGreaterThanOrEqual(m.colW - 4)
}

test('a Bot canvas in place spans the column and its frame has no inset', async ({ page, env, boot }) => {
  const tsx = `import { Section } from 'boathouse/canvas'\nexport default function Canvas() { return <Section id="s1" title="Wide">one line</Section> }\n`
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['wide-canvas'] = { match: 'make the wide canvas', tool: 'canvas_create', input: { title: 'Wide canvas', tsx } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const box = shownChat(page).box
  await box.fill('make the wide canvas')
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(page.frameLocator(`${SHOWN_CHAT} .transcript .canvas-card iframe`).getByText('one line')).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(1800)
  await page.screenshot({ path: shotPath('inline-canvas-full-width', `bot-${tag}.png`) })
  const inner = await page.frameLocator(`${SHOWN_CHAT} .transcript .canvas-card iframe`).locator('body').evaluate((b) => { const s = getComputedStyle(b), r = b.getBoundingClientRect(); return { left: r.left, margin: s.margin, padding: s.padding } })
  console.log('bot body', JSON.stringify(inner))
  flush(await measure(card))
})

test('a coding-session page in place spans the column and its frame has no inset', async ({ page, env }) => {
  test.setTimeout(240_000)
  const d = join(mkdtempSync(join(tmpdir(), 'cc-icw-')), 'icw-repo'); mkdirSync(d)
  writeFileSync(join(d, 'p.html'), '<!doctype html><body style="font:13px system-ui;color:var(--bh-fg)"><h3>Page</h3><p>content</p></body>')
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['add', '-A'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d })
  const { id } = await api(env, 'POST', '/api/claude-code/sessions', { path: d, engine: 'claude-code', prompt: 'hello', workspace: 'current' }) as { id: string }
  await showChat(page)
  await openSessionTab(page, id)
  const tab = page.getByTestId('code-session').filter({ visible: true })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 20_000 })
  const m = tab.getByLabel('Message to the session'); await m.fill('render p.html'); await sendNow(m)
  await expect.poll(async () => {
    for (const ap of await api(env, 'GET', '/api/approvals') as { approvalId: string; actionHash: string }[]) await api(env, 'POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => undefined)
    return JSON.stringify(await api(env, 'GET', `/api/claude-code/sessions/${id}/events`)).includes('Fake render:')
  }, { timeout: 90_000 }).toBe(true)
  const card = tab.getByTestId('cm-page').first()
  await card.scrollIntoViewIfNeeded()
  await expect(card.locator('iframe').contentFrame().getByText('content')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(800)
  await page.screenshot({ path: shotPath('inline-canvas-full-width', `code-${tag}.png`) })
  flush(await measure(card))
})
