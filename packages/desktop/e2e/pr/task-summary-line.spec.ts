import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

test('multiple tasks in one turn collapse to a summary line expandable via chevron', async ({ page, env }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['task-summary-multi'] = {
    match: 'task-summary-multi',
    tool: 'todo_write',
    input: {
      todos: [
        { id: 'a', content: 'Check applications and past finds', status: 'pending' },
        { id: 'b', content: 'Find and verify new matching employer postings', status: 'pending' },
        { id: 'c', content: 'Update the job dashboard and share new matches', status: 'pending' },
      ],
    },
  }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await page.locator('.rail-bot').first().click()
    const box = page.locator('.composer textarea')
    await box.fill('task-summary-multi')
    await box.press('Enter')

    // Summary line shows count, not individual task titles
    const summary = page.locator('.transcript .sysline details summary')
    await expect(summary).toHaveText('Added 3 tasks', { timeout: 20_000 })

    // Individual task titles not yet visible
    await expect(page.locator('.transcript .sysline details[open]')).not.toBeVisible()

    // Expand via chevron (clicking summary toggles details)
    await summary.click()
    const expanded = page.locator('.transcript .sysline details[open]')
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
    input: { todos: [{ id: 'a', content: 'Ship it', status: 'pending' }] },
  }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await page.locator('.rail-bot').nth(1).click() // another bot: the first test's summary line stays in bot 1's transcript
    const box = page.locator('.composer textarea')
    await box.fill('task-summary-single')
    await box.press('Enter')

    // Single task → original format (button.sysline, no details)
    const line = page.locator('.transcript button.sysline')
    await expect(line).toHaveText(/New task .Ship it./, { timeout: 20_000 })
    await expect(page.locator('.transcript .sysline details', { hasText: 'Ship it' })).toHaveCount(0) // the earlier multi-task test's group is still in this transcript
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})
