import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent/ff7bc213-f473-4f1e-8ab3-2474a4893dca/scratchpad'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('Settings › Engines & plugins shows "Allow unsigned plugins", off by default, and the choice persists', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.keyboard.press(`${MOD}+Alt+Shift+d`)
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await openSettingsPage(page, 'Engines & plugins')
  const sw = page.getByRole('switch', { name: 'Allow unsigned plugins' })
  await expect(sw).toBeVisible()
  await expect(page.getByText(/Only turn this on for plugins you trust/)).toBeVisible()
  await expect(sw).not.toBeChecked()
  await page.screenshot({ path: `${SHOTS}/engines.png` })
  await sw.click()
  await expect(sw).toBeChecked()
  const get = async () => ((await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { allowUnsignedPlugins: boolean }).allowUnsignedPlugins
  await expect.poll(get).toBe(true)
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Engines & plugins')
  await expect(page.getByRole('switch', { name: 'Allow unsigned plugins' })).toBeChecked()
  await page.getByRole('switch', { name: 'Allow unsigned plugins' }).click() // leave the shared server as we found it
  await expect.poll(get).toBe(false)
})

test('review dialog for a Claude Code plugin shows Unsigned, Claude Code and what is not loaded', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ allowUnsignedPlugins: true }) })
  const files = {
    '.claude-plugin/plugin.json': JSON.stringify({ name: 'hello-cc', version: '1.0.0', description: 'Says hello' }),
    'skills/hello/SKILL.md': '---\nname: hello\ndescription: Say hello\n---\nSay hello.',
    '.mcp.json': JSON.stringify({ mcpServers: { remote: { type: 'http', url: 'https://mcp.example.com/mcp' }, local: { command: 'node', args: ['x.js'] } } }),
    'hooks/hooks.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }), // an empty hooks file lists nothing since #905; a shell hook is listed, never run
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.keyboard.press(`${MOD}+Alt+Shift+d`)
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await openSettingsPage(page, 'Engines & plugins')
  const dir = mkdtempSync(join(tmpdir(), 'cc-plugin-'))
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text) }
  await env.app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as never }, dir)
  await page.getByRole('button', { name: /Install from URL/ }).click()
  await page.getByRole('button', { name: /Choose folder or zip/ }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByText('Unsigned', { exact: true })).toBeVisible()
  await expect(dlg.getByText('Claude Code plugin')).toBeVisible()
  const nl = dlg.getByRole('region', { name: 'Not loaded' })
  await expect(nl).toContainText('hooks/hooks.json')
  await expect(nl).toContainText('runs a shell command')
  await expect(nl).toContainText('runs a local program')
  await page.screenshot({ path: `${SHOTS}/review-cc.png` })
  await page.keyboard.press('Escape')
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ allowUnsignedPlugins: false }) })
})
