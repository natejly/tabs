import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildPrompt, cleanLine, fallbackLabel, Narrator, pickModel, scrub, scrubInput } from './narrator.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const rig = (summarize: (p: string) => Promise<string | undefined>, throttleMs = 40) => {
  const lines: (string | null)[] = [], prompts: string[] = []
  const n = new Narrator({ throttleMs, publish: (_a, l) => lines.push(l), summarize: async (_a, p) => (prompts.push(p), summarize(p)) })
  return { n, lines, prompts }
}

test('fallback labels are short phrases from the tool name, never its input', () => {
  const want: Record<string, string> = {
    bash: 'Running a command', box_shell: 'Running a command', host_shell: 'Running a command', host_session_send: 'Running a command',
    file_read: 'Reading a file', box_read_file: 'Reading a file', host_read_file: 'Reading a file', output_read: 'Reading a file',
    file_edit: 'Editing a file', file_create: 'Writing a file', host_write_file: 'Writing a file', box_write_file: 'Writing a file',
    grep: 'Finding files', glob: 'Finding files', file_search: 'Finding files', file_list: 'Finding files', box_list_directory: 'Finding files',
    web_search: 'Searching the web', web_fetch: 'Reading a page', computer: 'Using the computer',
    ask_bot: 'Asking a helper', spawn_subagent: 'Asking a helper', task: 'Asking a helper',
    memory_recall: 'Checking memory', conversation_search: 'Checking memory',
    gmail_search: 'Reading email', gmail_read: 'Reading email', gmail_send: 'Writing an email',
    calendar_events: 'Checking the calendar', docs_read: 'Reading a document',
  }
  for (const [tool, label] of Object.entries(want)) {
    assert.equal(fallbackLabel(tool), label, tool)
    assert.ok(!/[/\\]/.test(label), label)
  }
  assert.equal(fallbackLabel('mystery'), 'Thinking')
  assert.equal(fallbackLabel(undefined), 'Thinking')
  assert.equal(fallbackLabel('cat /etc/passwd'), 'Thinking')
})

test('cleanLine: one line, no quotes, at most 12 words', () => {
  assert.equal(cleanLine('"Searching your inbox for the Acme invoice."\nextra'), 'Searching your inbox for the Acme invoice…')
  assert.equal(cleanLine('a b c d e f g h i j k l m n o')!.split(' ').length, 12)
  assert.equal(cleanLine('  '), undefined)
  assert.equal(cleanLine(5), undefined)
  assert.equal(cleanLine('Reading /etc/passwd'), undefined)
})

test('summarizer input is scrubbed: secrets, sensitive keys, long values; tool output never included', () => {
  const key = 'sk-ant-api03-ABCDEFGHIJKLMNOP'
  const p = buildPrompt({
    thinking: `use ${key} and Bearer abc.def-ghi and {{vault:gh_token}} ` + 'x'.repeat(5000),
    tools: [{ name: 'vault_http', input: { url: 'https://a.test', headers: { Authorization: `Bearer ${key}`, 'X-Api-Key': 'plainvalue' }, body: 'y'.repeat(1000), password: 'hunter2' } }],
  })
  for (const bad of [key, 'abc.def-ghi', 'gh_token', 'plainvalue', 'hunter2', 'y'.repeat(200)]) assert.ok(!p.includes(bad), bad)
  assert.match(p, /vault_http/)
  assert.match(p, /https:\/\/a\.test/)
  assert.ok(p.length <= 6000)
  assert.equal(scrub('token AKIAIOSFODNN7EXAMPLE1'), 'token [hidden]')
  assert.ok(scrubInput({ q: 'z'.repeat(1000) }).length <= 300)
})

test('model pick: owner choice, Haiku on Anthropic, nano on OpenAI, none elsewhere', () => {
  const auto = { enabled: true, model: '' }
  assert.equal(pickModel({ ...auto, model: 'openai:gpt-5-mini' }, 'anthropic:x', 'anthropic:claude-haiku-5-5'), 'openai:gpt-5-mini')
  assert.equal(pickModel(auto, 'anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5'), 'anthropic:claude-haiku-5-5')
  assert.equal(pickModel(auto, 'anthropic:claude-sonnet-5-5', 'openai:gpt-5-nano'), 'anthropic:claude-haiku-5-5')
  assert.equal(pickModel(auto, 'openai:gpt-5', 'anthropic:claude-haiku-5-5'), 'openai:gpt-6-luna')
  assert.equal(pickModel(auto, 'fireworks:llama', 'anthropic:claude-haiku-5-5'), undefined)
})

test('throttle: a tool call shows its label at once; summaries come at most once per window and only with new activity', async () => {
  const { n, lines, prompts } = rig(async () => 'Summarized step…', 400)
  n.tool('a', 't1', 'gmail_search', { q: 'acme' })
  assert.deepEqual(lines, ['Reading email']) // immediate, no model call yet
  n.tool('a', 't1', 'gmail_search', { q: 'acme' }) // same call updating: ignored
  n.tool('a', 't2', 'gmail_read', { id: '1' })
  n.thinking('a', 'reading it')
  await sleep(40)
  assert.equal(prompts.length, 1) // first call is not delayed (nothing called yet)
  n.thinking('a', 'reading it more') // new activity inside the window
  n.thinking('a', 'reading it even more')
  await sleep(40)
  assert.equal(prompts.length, 1) // throttled
  await sleep(450)
  assert.equal(prompts.length, 2) // one call for the batch
  await sleep(500)
  assert.equal(prompts.length, 2) // no new activity, no call
  assert.ok(lines.includes('Summarized step…'))
})

test('end cancels a pending call, drops a late result and clears the line', async () => {
  let release!: (s: string) => void
  const { n, lines, prompts } = rig(() => new Promise((r) => (release = r)), 30)
  n.tool('a', 't1', 'web_fetch', {})
  await sleep(10)
  assert.equal(prompts.length, 1)
  n.thinking('a', 'more') // would schedule another call
  n.end('a')
  release('Late line…')
  await sleep(80)
  assert.equal(prompts.length, 1)
  assert.deepEqual(lines, ['Reading a page', null])
  n.end('a') // already ended: no second clear
  assert.equal(lines.length, 2)
})

test('errors keep the fallback label and stop retrying after two failures', async () => {
  const { n, lines, prompts } = rig(async () => { throw new Error('boom') }, 10)
  n.tool('a', 't1', 'box_shell', {})
  for (let i = 0; i < 4; i++) { await sleep(25); n.thinking('a', `step ${i}`) }
  await sleep(40)
  assert.equal(prompts.length, 2)
  assert.deepEqual(lines, ['Running a command'])
})

test('a tool call publishes the phrase, not the command or path', async () => {
  const { n, lines } = rig(async () => undefined, 400)
  n.tool('a', 't1', 'bash', { command: 'cat /etc/passwd', token: 'sk-ant-secret' })
  assert.equal(lines[0], 'Running a command')
  await sleep(30)
  assert.ok(lines.every((l) => l === 'Running a command'))
  n.end('a')
  assert.equal(lines.at(-1), null)
})

test('shimmer is static text under prefers-reduced-motion', () => {
  const css = readFileSync(new URL('../../../../desktop/src/renderer/src/styles.css', import.meta.url), 'utf8')
  const m = /@media \(prefers-reduced-motion: reduce\) \{ \.shimmer \{([^}]*)\}/.exec(css)
  assert.ok(m, 'reduced-motion rule for .shimmer')
  assert.match(m![1]!, /animation: none/)
  assert.match(m![1]!, /text-fill-color: currentColor/)
})
