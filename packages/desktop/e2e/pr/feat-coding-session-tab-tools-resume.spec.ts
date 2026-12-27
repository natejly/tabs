import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'
import { openSettingsPage } from '../settingsNav'

// A coding session's agent (real server, fake engine calling the session's own MCP tools) opens a website, a dev server and a dashboard beside its tab,
// lists them, closes one, and cannot close the owner's own tab. The owner's keyboard stays in the message box.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-tt-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const serve = async (title: string, body: string) => {
  const s = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<!doctype html><title>${title}</title><body style="font:16px system-ui;background:#fff;color:#111;padding:32px"><h1>${title}</h1><p>${body}</p>`) })
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  return { port: (s.address() as AddressInfo).port, close: () => s.close() }
}
const DASH = '<!doctype html><body style="font:16px system-ui;padding:24px"><h1>Build dashboard</h1><table border="1" cellpadding="8"><tr><th>Check</th><th>State</th></tr><tr><td>Unit tests</td><td>passing</td></tr></table></body>'

test('a coding session opens pages and a dashboard beside itself, lists them and closes one', async ({ page, env, size }, info) => {
  const narrow = size.width < 1200 // no split there: the tab waits in the strip, so the session stays in front
  test.setTimeout(240_000)
  const site = await serve('Project website', 'A page the session opened.'), dev = await serve('Dev server', 'Running locally.')
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  try {
    const { id } = (await api('POST', '/api/claude-code/sessions', { path: mkRepo('tt-repo'), engine: 'claude-code', prompt: 'Start the app', workspace: 'current' })) as { id: string }
    await showChat(page)
    await openSessionTab(page, id)
    const tab = page.getByTestId('code-session')
    await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
    if (narrow) await page.keyboard.press('ControlOrMeta+o') // the Stage alone: the chat drawer would cover the session
    const msg = tab.getByLabel('Message to the session')
    const log = async (): Promise<string[]> => { const e = await api('GET', `/api/claude-code/sessions/${id}/events`); return (Array.isArray(e) ? e : e.events).map((x: unknown) => JSON.stringify(x)).filter((x: string) => x.includes('Fake tool')) }
    /** Sends the tool call as the owner's message, then returns what the tool answered. */
    const tool = async (name: string, args: object): Promise<string> => {
      const n = (await log()).length
      await msg.fill(`tool ${name} ${JSON.stringify(args)}`)
      await msg.press('Enter')
      await expect.poll(async () => (await log()).length, { timeout: 60_000 }).toBeGreaterThan(n)
      return (await log()).at(-1)!
    }
    const tabNamed = (name: RegExp) => page.getByRole('tab', { name })
    const stays = async () => { await expect(tab).toBeVisible(); await expect(msg).toBeFocused() }

    await msg.click()
    if (narrow) {
      expect(await tool('show_tab', { what: 'web', url: String(dev.port) })).toContain(`http://localhost:${dev.port}/`)
      await expect(tabNamed(new RegExp(`localhost|Dev server`))).toHaveCount(1)
      await stays()
      await page.screenshot({ path: info.outputPath('1-narrow-waiting.png') })
      await expect(page.getByText(`opened localhost:${dev.port}`)).toBeVisible()
      await page.getByText('Show', { exact: true }).click()
      await expect(tabNamed(new RegExp(`localhost|Dev server`))).toHaveAttribute('aria-selected', 'true')
      await page.screenshot({ path: info.outputPath('2-narrow-shown.png') })
      await page.keyboard.press('ControlOrMeta+o')
      await tabNamed(/Start the app/).click() // back to the session to ask for the list
      expect(await tool('show_tab', { what: 'list' })).toContain(`localhost:${dev.port}`)
      return
    }
    expect(await tool('show_tab', { what: 'web', url: `http://127.0.0.1:${site.port}/` })).toContain('beside the session')
    await expect(tabNamed(/Project website/)).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 })
    await stays()
    await page.screenshot({ path: info.outputPath('1-website.png') })

    expect(await tool('show_tab', { what: 'web', url: String(dev.port) })).toContain(`http://localhost:${dev.port}/`)
    await expect(tabNamed(/Dev server/)).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 })
    await stays() // the second open took the first tool tab's pane, not the session's
    await page.screenshot({ path: info.outputPath('2-dev-server.png') })

    expect(await tool('html_render', { title: 'Build dashboard', html: DASH, tab: true })).toContain('opened as a tab beside it')
    await expect(tabNamed(/Build dashboard/)).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 })
    await stays()
    const dash = page.getByTestId('code-view-page').locator('iframe')
    await expect(dash).toHaveCSS('opacity', '1', { timeout: 20_000 }) // the frame stays transparent until the page has loaded
    await expect(dash.contentFrame().getByRole('heading', { name: 'Build dashboard' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('3-dashboard.png') })

    const listed = await tool('show_tab', { what: 'list' })
    for (const s of ['Project website', 'Dev server', 'Build dashboard', `localhost:${dev.port}`]) expect(listed).toContain(s)

    // split=false never takes the session's place: a tab that is not beside it waits in the strip.
    await tool('show_tab', { what: 'focus', ref: 'project website', split: false })
    await expect(page.getByText('Project website is waiting in the tab strip.')).toBeVisible()
    await stays()
    await expect(tabNamed(/Project website/)).toHaveAttribute('aria-selected', 'false')
    await expect(dash).toBeVisible()
    await page.waitForTimeout(1200) // let the toast finish opening
    await page.screenshot({ path: info.outputPath('3b-split-false.png') })
    // The owner's own Show brings it up full width; the session's tab brings the pair back.
    await page.getByText('Show', { exact: true }).click()
    await expect(tabNamed(/Project website/)).toHaveAttribute('aria-selected', 'true')
    await expect(tab).toBeHidden()
    await tabNamed(/^Mock reply: Start the app$/).first().click()
    await msg.click()
    await expect(dash).toBeVisible()

    await tool('show_tab', { what: 'focus', ref: 'project website' })
    await expect(tabNamed(/Project website/)).toHaveAttribute('aria-selected', 'true')
    await stays()

    await tool('show_tab', { what: 'close', ref: 'dev server' })
    await expect(tabNamed(/Dev server/)).toHaveCount(0)
    await expect(tabNamed(/Project website/)).toHaveCount(1)
    expect(await tool('show_tab', { what: 'list' })).not.toContain('Dev server')

    // The session's own tab is not one it can close.
    await tool('show_tab', { what: 'close', ref: 'tt-repo' })
    await expect(page.getByText('No tab of this session matches tt-repo.')).toBeVisible()
    await expect(tab).toBeVisible()

    await openSettingsPage(page, 'Tools')
    await page.getByText('Tabs beside the session').scrollIntoViewIfNeeded()
    await expect(page.getByText('Tabs beside the session')).toBeInViewport()
    await page.screenshot({ path: info.outputPath('4-settings.png') })
  } finally { site.close(); dev.close() }
})
