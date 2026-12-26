import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

// A plan with a step to go shows in the dock and its line is hidden (bcea6284c); a finished plan has no dock, so the one-line record stays: these tasks are already completed.
test('multiple tasks in one turn collapse to a summary line expandable via chevron', async ({ page, env }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['task-summary-multi'] = {
    match: 'task-summary-multi',
    tool: 'todo_write',
    input: {
      todos: [
        { id: 'a', content: 'Check applications and past finds', status: 'completed' },
        { id: 'b', content: 'Find and verify new matching employer postings', status: 'completed' },
        { id: 'c', content: 'Update the job dashboard and share new matches', status: 'completed' },
      ],
    },
  }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await page.locator('.rail-bot').first().click()
    const box = shownChat(page).box
    await box.fill('task-summary-multi')
    await box.press('Enter')

    // Summary line shows count, not individual task titles
    const summary = page.locator(`${SHOWN_CHAT} .transcript .sysline details summary`)
    await expect(summary).toHaveText('Added 3 tasks', { timeout: 20_000 })

    // Individual task titles not yet visible
    await expect(page.locator(`${SHOWN_CHAT} .transcript .sysline details[open]`)).not.toBeVisible()

    // Expand via chevron (clicking summary toggles details)
    await summary.click()
    const expanded = page.locator(`${SHOWN_CHAT} .transcript .sysline details[open]`)
    await expect(expanded).toBeVisible()
    await expect(expanded).toContainText('Check applications and past finds')
    await expect(expanded).toContainText('Find and verify new matching employer postings')
    await expect(expanded).toContainText('Update the job dashboard and share new matches')
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})

test('single task in one turn still shows the original line format', async ({ page, env }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['task-summary-single'] = {
    match: 'task-summary-single',
    tool: 'todo_write',
    input: { todos: [{ id: 'a', content: 'Ship it', status: 'completed' }] },
  }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await page.locator('.rail-bot').nth(1).click()
    const box = shownChat(page).box
    await box.fill('task-summary-single')
    await box.press('Enter')

    // Single task → original format (button.sysline, no details)
    const line = page.locator(`${SHOWN_CHAT} .transcript button.sysline`)
    await expect(line).toHaveText(/New task .Ship it./, { timeout: 20_000 })
    await expect(page.locator(`${SHOWN_CHAT} .transcript .sysline details`)).not.toBeVisible()
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})
