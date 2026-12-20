import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatGptAdminRequest, CHATGPT_WORKSPACE_LIMIT_LINE, isChatGptWorkspaceLimit } from './chatgptLimit.js'

// The two shapes Codex sends (fixture): the machine code and the sentence.
const CODE = '{"error":{"code":"subscription_sharing_workplace_individual_usage_limit_exceeded"}}'
const TEXT = "You reached your workspace's limit for using ChatGPT in other apps. Ask your workspace admin to increase it."
test('the workspace cap is told from a personal limit', () => {
  assert.ok(isChatGptWorkspaceLimit(CODE))
  assert.ok(isChatGptWorkspaceLimit(TEXT))
  assert.ok(isChatGptWorkspaceLimit(CHATGPT_WORKSPACE_LIMIT_LINE))
  assert.ok(!isChatGptWorkspaceLimit('subscription_sharing_usage_limit_exceeded'))
  assert.ok(!isChatGptWorkspaceLimit('Codex usage limit reached.'))
  assert.ok(!isChatGptWorkspaceLimit(undefined))
})
test('the request names the app and fills in what is known', () => {
  const r = chatGptAdminRequest({ plan: 'Business', at: Date.UTC(2026, 11, 20, 14, 3) })
  assert.match(r, /ChatGPT plan in Tabs/)
  assert.match(r, /admin\.openai\.com/)
  assert.match(r, /ChatGPT plan: Business; limit reached 2026-12-20 14:03 UTC/)
  assert.doesNotMatch(chatGptAdminRequest(), /\(/)
})
