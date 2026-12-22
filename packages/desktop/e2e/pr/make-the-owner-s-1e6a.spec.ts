import { expect, openBotChat, test } from '../fixtures'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { openSettingsPage } from '../settingsNav'

// The default look: T3 Chat Dark, a wide chat column, and replies shown a paragraph at a time. This suite's server is seeded with the older look, so the defaults are put back first.
const LOOK = { theme: DEFAULT_SETTINGS.theme, themeLight: DEFAULT_SETTINGS.themeLight, themeDark: DEFAULT_SETTINGS.themeDark, chatWidth: DEFAULT_SETTINGS.chatWidth, responseStreaming: DEFAULT_SETTINGS.responseStreaming }

test('the default look paints T3 Chat Dark with a wide column, and Settings shows those choices', async ({ page, env, theme }) => {
  const hdr = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const put = (body: Record<string, unknown>) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr, body: JSON.stringify(body) })
  try {
    expect(LOOK).toEqual({ theme: 't3-chat-dark', themeLight: 't3-chat', themeDark: 't3-chat-dark', chatWidth: 'wide', responseStreaming: 'paragraph' })
    expect((await put(LOOK)).status).toBe(200)
    await openBotChat(page, 'Bot 13')
    const root = page.locator('html')
    await expect(root).toHaveAttribute('data-theme-id', 't3-chat-dark', { timeout: 15_000 })
    await expect(root).toHaveAttribute('data-theme', 'dark')
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--col-w'))).toBe('1200px')
    await openSettingsPage(page, 'Appearance')
    await expect(page.locator('[data-setting="appearance.chat-width"]').getByRole('radio', { name: 'Wide' })).toBeChecked()
    await openSettingsPage(page, 'Chat')
    await expect(page.locator('[data-setting="chat.response-streaming"]').getByRole('radio', { checked: true })).not.toHaveText(/Wait for full reply/)
  } finally { await put({ theme, themeLight: 'light', themeDark: 'dark', chatWidth: 'default', responseStreaming: 'full' }) }
})
