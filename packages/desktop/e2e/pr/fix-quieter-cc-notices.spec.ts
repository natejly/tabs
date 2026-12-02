import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// Claude Code session notices are one muted line: a failed session is one row (its reason inline, details on click), a settled question is "Asked: <header> -> <answer>". An open question stays a card.
const Q = { title: 'Claude Code: Skip floors', questions: [{ id: 'q', header: 'Skip floors', question: 'Should the last three checks also go?', options: [{ id: 'a', label: 'Keep those 3' }], multi: false }] }

test('a failed session with a button is one compact row, a button-less status row is hidden, and a settled question collapses', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, Q }: any) => {
    const orig = window.fetch.bind(window)
    const now = Date.now()
    const w = (n: number, body: object) => ({ seq: n, updatedSeq: n, entryId: `w${n}`, agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', fallback: 'x', ...body } })
    const entries = [
      w(1, { type: 'core.notice', state: 'active', data: { id: 'code:s1', pluginId: 'claude-code', kind: 'result', title: 'Failed: hello what hardware are you on', summary: 'boathouse (sliger). Stalled: No activity for 5 min', actionable: true, row: 'bad', actions: [{ id: 'open', label: 'Open', navigate: 'settings:general' }], createdAt: now } }),
      w(4, { type: 'core.notice', state: 'done', data: { id: 'code:old', pluginId: 'claude-code', kind: 'result', title: 'Ready for review: old status line', summary: 'Not pushed: the work is local only', actionable: true, row: 'ok', createdAt: now } }),
      w(2, { type: 'claude-code.questions', state: 'done', note: 'Keep those 3 (Recommended)', data: Q }),
      w(3, { type: 'claude-code.questions', state: 'active', data: { ...Q, title: 'Claude Code: Open one', questions: [{ ...Q.questions[0], header: 'Open one', question: 'Pick a thing?' }] } }),
    ]
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === `/api/agents/${agentId}/transcript`) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, Q })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)

  const rows = page.locator('details.wg-srow')
  await expect(rows).toHaveCount(2, { timeout: 15_000 })
  const failed = rows.nth(0)
  await expect(failed).toContainText('Failed: hello what hardware are you on')
  await expect(failed).toContainText('Stalled: No activity for 5 min')
  expect(await failed.evaluate((el) => (el as HTMLElement).getBoundingClientRect().height)).toBeLessThan(40)
  await expect(page.getByText('Claude Code failed on')).toHaveCount(0)
  await expect(page.getByText('Ready for review: old status line')).toHaveCount(0) // a status row with no buttons is hidden: the Bot says it in words now

  const asked = rows.nth(1)
  await expect(asked).toContainText('Asked: Skip floors → Keep those 3 (Recommended)')
  await expect(asked.getByText('Should the last three checks also go?')).toBeHidden()
  await asked.locator('summary').click()
  await expect(asked.getByText('Should the last three checks also go?')).toBeVisible()

  await expect(page.getByText('Pick a thing?')).toBeVisible() // unanswered: still a card
})
