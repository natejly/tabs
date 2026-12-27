import { expect, test, deleteBotsItCreates } from '../fixtures'
import { openSessions } from '../stage'
import { stub } from '../codeSessionStub'

// Coding sessions: the agent's reply keeps its bubble (fill, radius) but spans the whole transcript column, even a one-word reply.
deleteBotsItCreates()
const SHOTS = process.env.SHOT_DIR
// The small window stacks the chat over the Sessions panel, so the session row can't be clicked there; the layout under test is the large one.
test.beforeEach(({}, info) => { test.skip(!info.project.name.startsWith('large'), 'large projects only') })

test('coding reply bubble spans the full lane; owner bubble stays shrink-to-fit', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.addInitScript(() => {
    const orig = window.fetch.bind(window)
    const now = Date.now()
    const evs = [
      { kind: 'note', text: 'Owner: add a greeting helper', from: 'owner', first: true },
      { kind: 'text', text: 'I added `greet()` to **src/greeting.ts**.\n\n- It trims the name\n- It falls back to "friend"\n\n```ts\nexport const greet = (n?: string) => `Hello, ${n?.trim() || "friend"}`\n```' },
      { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 5000, subtype: 'success' },
      { kind: 'note', text: 'Owner: thanks, anything else?', from: 'owner' },
      { kind: 'text', text: 'Done.' },
      { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 5000, subtype: 'success' },
    ].map((e, i) => ({ seq: i + 1, at: now - (10 - i) * 1000, ...e }))
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === '/api/claude-code/sessions/s1/events') return new Response(JSON.stringify(evs.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0))), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const lane = page.locator('.ct-lane')
  const texts = lane.locator('.ct-text')
  await expect(texts).toHaveCount(2)
  await expect(lane.locator('.ct-bubble').first()).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/coding-full-width-replies-${info.project.name}.png` })

  const laneW = (await lane.boundingBox())!.width
  for (const i of [0, 1]) { // the long reply and the one-word "Done."
    const el = texts.nth(i)
    const w = (await el.boundingBox())!.width
    expect(w, `reply ${i} width vs lane ${laneW}`).toBeGreaterThan(laneW - 4)
    expect(await el.evaluate((e) => getComputedStyle(e).backgroundColor), 'still a filled bubble').not.toBe('rgba(0, 0, 0, 0)')
  }
  const owner = (await lane.locator('.ct-bubble').first().boundingBox())!.width
  expect(owner, 'owner bubble is not full width').toBeLessThan(laneW * 0.8 + 1)
})
