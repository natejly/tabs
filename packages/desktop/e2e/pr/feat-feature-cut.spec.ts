import { expect, test } from '../fixtures'
import { call } from '../chatfix'
import { openSettingsPage } from '../settingsNav'

// OpenCode, Cursor, ACP and pasted API keys are gone: Claude Code and Codex are the only engines, Settings > Models has no key fields, Sign in with ChatGPT stays.
test.use({ keys: false })

test('Models: only Claude Code and Codex engines, no API-key fields, ChatGPT sign-in present', async ({ page, env }) => {
  await openSettingsPage(page, 'Models')
  const sec = page.locator('.settings-page')
  await expect(sec.getByRole('group', { name: 'ChatGPT plan' })).toBeVisible()
  await expect(sec.getByRole('button', { name: /sign in with chatgpt|connect chatgpt/i }).first()).toBeVisible()
  await expect(sec.getByRole('group', { name: 'API keys' })).toHaveCount(0)
  await expect(sec.locator('input[type="password"]')).toHaveCount(0)
  await expect(sec.getByText(/api key/i)).toHaveCount(0)
  const eng = (await call(env, 'GET', '/api/claude-code/engines')) as { engines: { id: string }[] }
  expect(eng.engines.map((e) => e.id).sort()).toEqual(['claude-code', 'codex'])
})
