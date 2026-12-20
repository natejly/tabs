import { mkdirSync } from 'node:fs'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { openStagePanel } from '../stage'
import { shotPath } from '../shot'

// Animated disclosures (tool group, tool row, thinking, approval Details, plan done rows), the solid stream caret, the leading-icon chevron and the connector rail. Transcript is stubbed (the server is untouched); Dev mode shows tool cards and the caret.
const MARK = 'POLISH-MARK'
type Entry = { seq: number; updatedSeq: number; entryId: string; agentId: string; sessionId: string; createdAt: number; body: unknown }

const tool = (i: number, status: 'done' | 'error') => ({ kind: 'tool_call', toolUseId: `tu${i}`, name: 'Bash', input: { command: `echo ${MARK}-${i}` }, status, output: `${MARK}-out-${i}`, startedAt: Date.now() - 2000, endedAt: Date.now() - 1000 })

test('disclosures animate and hide when closed, the caret is solid, rows swap their icon for a chevron', async ({ page, env }, testInfo) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const at = Date.now()
  const bodies: unknown[] = [
    { kind: 'user_message', text: 'first', initiator: 'user' },
    { kind: 'thinking', summary: `Weighing the options.\n${MARK}-thinking line two.`, streaming: false },
    tool(1, 'done'), tool(2, 'done'), tool(3, 'done'),
    { kind: 'assistant_text', text: 'Group one done.', streaming: false },
    { kind: 'user_message', text: 'second', initiator: 'user' },
    tool(4, 'done'), tool(5, 'error'),
    { kind: 'assistant_text', text: 'Group two done.', streaming: false },
    { kind: 'plan', todos: [{ content: 'Done one', status: 'completed', id: 's1' }, { content: 'Done two', status: 'completed', id: 's2' }, { content: 'Still to do', status: 'pending', id: 's3' }] },
    { kind: 'approval', approvalId: 'ap-polish', toolUseId: 'tua', surface: 'writes', title: 'Write a file?', summary: 'Write notes.txt in the Bot computer', detail: `{"path":"notes.txt","content":"${MARK}-detail"}`, status: 'pending', expiresAt: Date.now() + 3_600_000 },
    { kind: 'assistant_text', text: 'Streaming along with more words', streaming: true },
  ]
  const entries: Entry[] = bodies.map((body, i) => ({ seq: i + 1, updatedSeq: i + 1, entryId: `cp${i}`, agentId: env.throwaway, sessionId, createdAt: at + i, body }))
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
  await expect(page.getByRole('region', { name: 'Chat with Throwaway' })).toBeVisible()

  const dir = shotPath('chat-polish', testInfo.project.name)
  mkdirSync(dir, { recursive: true })
  const shot = (name: string) => shownChat(page).root.first().screenshot({ path: `${dir}/${name}.png` })
  const settle = () => page.waitForTimeout(350) // longer than --dur-snap plus the 150ms row stagger

  // Caret: present while streaming, and solid.
  const caret = page.locator('.md.caret > :last-child').first()
  await expect(caret).toBeVisible()
  const after = await caret.evaluate((e) => { const s = getComputedStyle(e, '::after'); return { content: s.content, anim: s.animationName } })
  expect(after.content).not.toBe('none')
  expect(after.anim).toBe('none')

  // Tool group (neutral): trailing chevron gone, lead chevron hidden until hover / open.
  const group = page.locator('.tool-group').first()
  const head = group.locator('.tool-group-head')
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await expect(head.locator('.chev:not(.lead-chev)')).toHaveCount(0)
  const lead = head.locator('.lead-chev'), dot = head.locator('.tool-dot')
  await expect(lead).toHaveCSS('opacity', '0')
  await expect(dot).toHaveCSS('opacity', '1')
  await head.scrollIntoViewIfNeeded()
  await settle() // 900x600: the transcript is still scrolling to its end, and a row that moves out from under the pointer drops the hover
  await head.hover()
  await expect(lead).toHaveCSS('opacity', '1')
  await expect(dot).toHaveCSS('opacity', '0')
  await shot('group-hover')
  await page.mouse.move(0, 0)

  // Failed group: the state dot never hides.
  const failHead = page.locator('.tool-group-head', { has: page.locator('.tool-dot.failed') }).first()
  await failHead.hover()
  await expect(failHead.locator('.tool-dot.failed')).toHaveCSS('opacity', '1')
  await page.mouse.move(0, 0)

  // Open: content appears, aria flips, rail is 1px.
  await shot('group-closed')
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(group.locator('.tool-group-body')).toBeVisible()
  await expect(group.getByText(`echo ${MARK}-1`)).toBeVisible()
  expect(await head.getAttribute('aria-controls')).toBe(await group.locator('.collapse').first().getAttribute('id'))
  await expect(lead).toHaveCSS('opacity', '1') // stays a chevron while open, even unhovered
  await page.mouse.move(0, 0)
  await settle()
  expect(await group.locator('.tool-group-body').evaluate((e) => getComputedStyle(e).borderLeftWidth)).toBe('1px')
  await shot('group-open')

  // Nested tool row opens too.
  const row = group.locator('.tool-head').first()
  await expect(row.locator('.chev:not(.lead-chev)')).toHaveCount(0)
  await row.click()
  await expect(group.getByText(`${MARK}-out-1`)).toBeVisible()
  await shot('row-open')
  await row.click()

  // Close: unreachable by Tab and absent from the a11y tree, though still mounted.
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await settle()
  const closed = group.locator('.collapse').first()
  await expect(closed).toHaveJSProperty('inert', true)
  await expect(closed).toHaveCSS('visibility', 'hidden')
  expect(await group.ariaSnapshot()).not.toContain(MARK)
  await head.focus()
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('.collapse:not(.open)')), `Tab ${i} landed in collapsed content`).toBe(false)
  }

  // Thinking.
  const think = page.locator('.thinking-row').first()
  const thead = think.locator('.thinking-head')
  await expect(thead).toHaveAttribute('aria-expanded', 'false')
  await expect(think.getByText(`${MARK}-thinking`)).toBeHidden()
  await shot('thinking-closed')
  await thead.click()
  await expect(thead).toHaveAttribute('aria-expanded', 'true')
  await expect(think.getByText(`${MARK}-thinking`)).toBeVisible()
  await settle()
  await shot('thinking-open')
  await thead.click()
  await expect(think.getByText(`${MARK}-thinking`)).toBeHidden()

  // Approval Details.
  const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
  const toggle = card.locator('.approval-details-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(card.getByText(`${MARK}-detail`)).toBeHidden()
  await shot('approval-closed')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(card.getByText(`${MARK}-detail`)).toBeVisible()
  await settle()
  await shot('approval-open')
  await toggle.click()
  await expect(card.getByText(`${MARK}-detail`)).toBeHidden()

  // Plan done rows.
  const plan = (await openStagePanel(page, 'Details')).locator('.plan-card')
  const ptoggle = plan.locator('.plan-done-toggle')
  await expect(ptoggle).toHaveAttribute('aria-expanded', 'false')
  await expect(plan.getByText('Done one')).toBeHidden()
  await plan.screenshot({ path: `${dir}/plan-closed.png` })
  await ptoggle.click()
  await expect(plan.getByText('Done one')).toBeVisible()
  await settle()
  await plan.screenshot({ path: `${dir}/plan-open.png` })
  await ptoggle.click()
  await expect(plan.getByText('Done one')).toBeHidden()
  await page.keyboard.press('ControlOrMeta+i') // the panel covers the chat at the small size
  await expect(page.locator('.chat-stage')).not.toHaveAttribute('data-stage', 'on')

  // Reduced motion: no transition, state flips at once, nothing animates.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  try {
    await head.click()
    await expect(group.locator('.tool-group-body')).toBeVisible()
    expect(await group.locator('.collapse').first().evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration))).toBe(0)
    expect(await group.locator('.tool-group-body > *').first().evaluate((e) => getComputedStyle(e).animationName)).toBe('none')
    expect(await caret.evaluate((e) => getComputedStyle(e, '::after').animationName)).toBe('none')
    await shot('group-open-reduced-motion')
  } finally {
    await page.emulateMedia({ reducedMotion: null })
  }
})
