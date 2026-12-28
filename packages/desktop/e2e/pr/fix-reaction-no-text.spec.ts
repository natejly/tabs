import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

// "thanks" gets a reaction and nothing else: no Bot text at any moment, no typing dots or empty gap left behind.
// Words written after the reaction are the reply, and then there is no reaction. Mocked model only.
type Watched = Window & { __said?: string[]; __watch?: MutationObserver }

/** Notes every text a Bot bubble has from now on, also one that is gone a frame later. */
const watch = (page: Page) => page.evaluate((chat) => {
  const w = window as Watched
  w.__watch?.disconnect()
  const texts = () => [...document.querySelectorAll(`${chat} .transcript .bot-item .md`)].map((e) => e.textContent?.trim() ?? '')
  const before = new Set(texts())
  const said = (w.__said = [] as string[])
  w.__watch = new MutationObserver(() => { for (const t of texts()) if (t && !before.has(t) && !said.includes(t)) said.push(t) })
  w.__watch.observe(document.body, { subtree: true, childList: true, characterData: true })
}, SHOWN_CHAT)
const said = (page: Page) => page.evaluate(() => (window as Watched).__said ?? [])

test('a reaction is the whole reply: no text ever shows, and nothing is left under the message', async ({ page, env }) => {
  test.skip(test.info().project.name !== 'large-dark', 'large-dark only')
  const before = readFileSync(env.fakeScript, 'utf8')
  const put = (patch: Record<string, unknown>) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(patch) })
  try {
    // What a new install has, unlike the fixture: replies show while they are written (so a flash of one is visible), tool rows are hidden.
    expect((await put({ responseStreaming: 'paragraph', showBotToolCalls: false })).ok).toBe(true)
    writeFileSync(env.fakeScript, JSON.stringify({
      ...JSON.parse(before),
      'rnt-answer': { match: 'is the build ready', flow: [{ say: { text: 'The build is ready.\n\nIt took four minutes, all tests passed.', ms: 900 } }] },
      'rnt-thanks': { match: 'thanks a lot', flow: [{ pauseMs: 400, tool: 'react', input: { emoji: '👍' } }, { say: { text: 'NO_REPLY', ms: 900 } }] },
      'rnt-words': { match: 'thanks, and is the site up', flow: [{ pauseMs: 400, tool: 'react', input: { emoji: '👍' } }, { say: { text: 'Yes, the site is up.', ms: 900 } }] },
    }))
    await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
    const { box } = shownChat(page)
    const tr = page.locator(`${SHOWN_CHAT} .transcript`).first()

    // An ordinary answer streams (a paragraph at a time), which also shows that the watcher sees text while it grows.
    await watch(page)
    await box.fill('is the build ready')
    await box.press('Enter')
    await expect(tr.locator('.bot-item', { hasText: 'all tests passed.' })).toBeVisible()
    expect((await said(page)).length, 'the watcher saw the answer grow').toBeGreaterThan(1)
    await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toHaveCount(0)

    const items = await tr.locator('.bot-item').count()
    const pills = tr.locator('.reaction-pill.bot', { hasText: '👍' }), had = await pills.count() // another spec may have left one in this chat
    await watch(page)
    await box.fill('thanks a lot')
    await box.press('Enter')
    const mine = tr.getByText('thanks a lot', { exact: true })
    await expect(pills).toHaveCount(had + 1)
    await expect(pills.last()).toBeVisible()
    await expect(page.locator(`${SHOWN_CHAT} .typing-row`), 'no typing dots left').toHaveCount(0)
    await page.waitForTimeout(2000) // one more model round would have written its text by now
    expect(await said(page), 'no Bot text at any moment').toEqual([])
    await expect(tr.locator('.bot-item'), 'no Bot bubble, not an empty one either').toHaveCount(items)
    await expect(mine).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('after.png') })

    // Nothing with a height of its own sits under the message and its reaction.
    const under = await tr.evaluate((el) => {
      const pill = [...el.querySelectorAll('.reaction-pill.bot')].at(-1)!, end = pill.getBoundingClientRect().bottom
      return [...el.querySelectorAll('*')].filter((x) => { const r = x.getBoundingClientRect(); return r.top >= end - 1 && r.height > 1 && r.width > 1 && (x.textContent ?? '').trim() }).map((x) => `${x.className}: ${x.textContent!.trim().slice(0, 60)}`)
    })
    expect(under).toEqual([])

    // The other half: words after the reaction show, and take its place.
    await box.fill('thanks, and is the site up?')
    await box.press('Enter')
    await expect(tr.locator('.bot-item', { hasText: 'Yes, the site is up.' })).toBeVisible()
    await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toHaveCount(0)
    await expect(tr.locator('.bot-item'), 'one bubble, the answer').toHaveCount(items + 1)
    await expect(pills, 'no reaction beside the words').toHaveCount(had + 1)
  } finally { writeFileSync(env.fakeScript, before); await put({ responseStreaming: 'full', showBotToolCalls: true }) }
})
