import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { call, longChat } from '../chatfix'
import { expect, setMainSize, test } from '../fixtures'
import { openLibraryFile } from '../library'

const DOC = `# Wide doc\n\nIntro paragraph.\n\n\`\`\`js\n${'const longIdentifier = 1; '.repeat(20)}\n\`\`\`\n\n| a | b |\n|---|---|\n| ${'word '.repeat(60)} | 2 |\n\nEnd.\n`
const shot = async (page: Page, name: string, theme: string) => {
  const dir = process.env.MD_SHOT_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${process.env.MD_SHOT_TAG ?? 'after'}-${name}-${theme}.png`) })
}
const sheet = (pane: Locator) => pane.locator('.viewer-doc').evaluate((d) => {
  const body = d.parentElement!.getBoundingClientRect()
  return { w: d.getBoundingClientRect().width, pane: body.width, overflow: d.scrollWidth - d.clientWidth, page: document.documentElement.scrollWidth - document.documentElement.clientWidth }
})

test('md viewer sheet fills the pane; view and edit match; narrow has no overflow', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; app: any }
  const bots = await call(e, 'GET', '/api/agents') as { id: string; name: string }[]
  const name = `wider-${theme}.md`
  await call(e, 'POST', '/api/files', { agentId: bots.find((x) => x.name === 'Bot 01')!.id, name, text: DOC })
  await setMainSize(e.app, page, 1600, 900)
  const pane = await openLibraryFile(page, 'Bot 01', name)
  await expect(pane.locator('.viewer-doc .md-table')).toBeVisible()
  const view = await sheet(pane)
  expect(view.w, `sheet ${view.w} of pane ${view.pane}`).toBeGreaterThanOrEqual(view.pane * 0.85)
  expect(view.overflow).toBeLessThanOrEqual(0)
  expect(view.page).toBe(0)
  await shot(page, 'viewer-wide', theme)

  // full screen: capped (140ch), still centred
  await page.getByTestId('fullscreen').click()
  await page.waitForTimeout(300)
  const full = await sheet(pane)
  expect(full.w, `ultra-wide sheet ${full.w} is capped`).toBeLessThanOrEqual(1400)
  expect(full.w).toBeGreaterThan(view.w - 1)
  await shot(page, 'viewer-full', theme)

  // edit mode matches view mode
  await pane.getByRole('radio', { name: 'Edit' }).click()
  await page.waitForTimeout(300)
  const edit = await sheet(pane)
  expect(Math.abs(edit.w - full.w), `edit ${edit.w} vs view ${full.w}`).toBeLessThanOrEqual(1)
  await pane.getByRole('radio', { name: /View|Read|Preview/ }).first().click().catch(() => {})
  await page.getByTestId('fullscreen').click().catch(() => {})

  // narrow
  await setMainSize(e.app, page, 700, 800)
  await page.waitForTimeout(400)
  const n = await sheet(pane)
  console.log("WIDTHS", theme, JSON.stringify({ stage1600: view, full, edit, narrow700: n }))
  expect(n.overflow).toBeLessThanOrEqual(0)
  expect(n.page).toBe(0)
  expect(n.w).toBeGreaterThanOrEqual(n.pane * 0.9)
  await shot(page, 'viewer-narrow', theme)
})

test('chat column is wider; transcript and composer line up; user bubble stays ~70%', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  await longChat(page, e, 'Wide Bot', 3)
  await setMainSize(e.app, page, 1800, 900)
  await page.waitForTimeout(500)
  const m = await page.evaluate(() => {
    const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    const col = r('.chat .transcript-col'), comp = r('.chat .composer'), own = document.querySelector('.chat .bubble.user')!.getBoundingClientRect()
    return { col: col.width, colL: col.left, comp: comp.width, compL: comp.left, own: own.width, pane: r('.chat .transcript').width }
  })
  console.log("CHATW", theme, JSON.stringify(m))
  expect(m.col, `column ${m.col} of pane ${m.pane}`).toBeGreaterThanOrEqual(900)
  expect(Math.abs(m.col - m.comp), `transcript ${m.col} vs composer ${m.comp}`).toBeLessThanOrEqual(1)
  expect(Math.abs(m.colL - m.compL)).toBeLessThanOrEqual(1)
  expect(m.own, `user bubble ${m.own} of column ${m.col}`).toBeLessThanOrEqual(m.col * 0.75)
  await shot(page, 'chat-wide', theme)
  await setMainSize(e.app, page, 700, 800)
  await page.waitForTimeout(400)
  const n = await page.evaluate(() => ({ col: document.querySelector('.chat .transcript-col')!.getBoundingClientRect().width, comp: document.querySelector('.chat .composer')!.getBoundingClientRect().width }))
  expect(Math.abs(n.col - n.comp)).toBeLessThanOrEqual(1)
  await shot(page, 'chat-narrow', theme)
})
