import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { PRODUCT_PROMPT } from '../../prompt.js'
import { resourcePath } from '../../resources.js'
import { BUILTIN } from '../builtin.js'
import claudeCode from './index.js'

// One source of truth for coding: the claude-code guide and tool descriptions. The old prose named tools and places that no longer exist.
const GONE = ['cursor_run', 'codex_run', 'Coding tab', 'claude_code_merge', 'claude_code_wait', 'claude_code_logs', 'claude_code_note', 'claude_code_interrupt', '../wt-', 'cursor-agent', 'Tabs pushes after merge']
const skillDocs = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? skillDocs(path.join(dir, e.name)) : /\.md$/.test(e.name) ? [fs.readFileSync(path.join(dir, e.name), 'utf8')] : []))

test('the removed tools are not in any plugin tool list', () => {
  const names = BUILTIN.flatMap((p) => p.tools.map((t) => t.name))
  for (const n of ['claude_code_merge', 'claude_code_wait', 'claude_code_logs', 'claude_code_note', 'claude_code_interrupt', 'cursor_run', 'codex_run']) assert.ok(!names.includes(n), n)
  assert.deepEqual(claudeCode.tools.map((t) => t.name), ['code', 'code_control', 'code_terminal', 'terminal_read', 'code_status', 'code_pr', 'request_link_machine']) // request_link_machine: 078cadd7e (C5)
  assert.ok(!BUILTIN.some((p) => p.id === 'coding'))
})

test('no contradictory coding prose in the prompt, the guide, the tool list or the shipped skills', () => {
  const tools = claudeCode.tools.map((t) => `${t.name} ${t.description} ${JSON.stringify(t.properties)}`).join('\n')
  const where: Record<string, string> = { prompt: PRODUCT_PROMPT, guide: claudeCode.guide ?? '', tools, skills: skillDocs(resourcePath('docs', 'skills')).join('\n') }
  for (const [k, text] of Object.entries(where)) for (const g of GONE) assert.ok(!text.includes(g), `${k} still says "${g}"`)
  assert.equal(fs.existsSync(resourcePath('docs', 'skills', 'coding')), false)
})

test('the guide matches the thin flow: self-contained brief, owner notified directly, no polling, no approving, no merging', () => {
  const g = claudeCode.guide ?? ''
  assert.match(g, /self-contained brief/)
  assert.match(g, /notified directly/)
  assert.match(g, /do not poll/)
  assert.match(g, /you cannot approve for them/)
  assert.match(g, /You do not merge/)
})
