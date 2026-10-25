import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

// Todo cards (#158, #129): the Details panel shows the plan as cards; done items collapse; cancelled ones are hidden.
test('todo cards: plan renders as cards, done collapsed, cancelled hidden, dependency named', async ({ page, env }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['qa1025-todo'] = {
    match: 'qa1025-todo',
    tool: 'todo_write',
    input: {
      todos: [
        { id: 'a', content: 'Draft the report', status: 'completed' },
        { id: 'b', content: 'Review the draft', status: 'in_progress', dependsOn: ['a'] },
        { id: 'c', content: 'Send it out', status: 'pending', dependsOn: ['b'] },
        { id: 'd', content: 'Abandoned idea', status: 'cancelled' },
      ],
    },
  }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await page.locator('.rail-bot').nth(2).click()
    const box = page.locator('.composer textarea')
    await box.fill('qa1025-todo')
    await box.press('Enter')
    const pane = page.locator('.right-pane')
    if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
    await pane.getByRole('tab', { name: 'Details' }).click()
    const plan = pane.getByRole('list', { name: 'Plan' })
    await expect(plan).toBeVisible({ timeout: 20_000 })
    await expect(plan.getByText('Review the draft', { exact: true })).toBeVisible()
    await expect(plan.getByText('Send it out', { exact: true })).toBeVisible()
    await expect(plan.getByText('after: Review the draft')).toBeVisible()
    await expect(plan.getByText('Abandoned idea')).toHaveCount(0)
    await expect(plan.getByText('Draft the report', { exact: true })).toHaveCount(0)
    await plan.getByRole('button', { name: '1 done' }).click()
    await expect(plan.getByText('Draft the report', { exact: true })).toBeVisible()
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})
