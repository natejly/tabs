import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildPrompt, clip, cleanLine, describe, fallbackLabel, Narrator, pickModel, scrub, scrubInput } from './narrator.js'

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
    memory_recall: 'Checking memory', conversation_search: 'Searching past conversations',
    gmail_search: 'Reading your email', gmail_read: 'Reading your email', gmail_send: 'Sending an email', gmail_modify: 'Updating your email', x_read_file: 'Reading a file',
    calendar_events: 'Reading your calendar', calendar_create: 'Updating your calendar', gcal_list_events: 'Reading your calendar', contacts_find: 'Looking up a contact', docs_read: 'Reading your documents',
  }
  for (const [tool, label] of Object.entries(want)) {
    assert.equal(fallbackLabel(tool), label, tool)
    assert.ok(!/[/\\]/.test(label), label)
  }
  assert.equal(fallbackLabel('mystery'), 'Thinking')
  assert.equal(fallbackLabel('mcp_x_post'), 'Thinking') // unmapped: no raw id
  assert.equal(fallbackLabel(undefined), 'Thinking')
  assert.equal(fallbackLabel('cat /etc/passwd'), 'Thinking')
})

test('cleanLine: one line, no quotes, at most 12 words', () => {
  assert.equal(cleanLine('"Searching your inbox for the Acme invoice."\nextra'), 'Searching your inbox for the Acme invoice')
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
  assert.deepEqual(lines, ['Searching inbox']) // immediate, no model call yet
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
  assert.ok(lines.includes('Summarized step')) // clip drops the trailing ellipsis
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

test('describe: browser steps show host only, never typed text, query or credentials', () => {
  assert.equal(describe('chrome', { action: 'navigate', url: 'https://user:pass@www.x.com/a?token=abc123' }), 'Opening x.com')
  assert.equal(describe('browser_navigate', { url: 'ftp://x.com' }), 'Opening a page')
  assert.equal(describe('browser_new_tab', { url: 'http://flights.google.com/x' }), 'Opening flights.google.com')
  assert.equal(describe('browser_navigate', { url: 'nonsense' }), 'Opening a page')
  assert.equal(describe('browser_click', { target: 'e3', _label: 'Search' }), 'Clicking Search')
  assert.equal(describe('browser_click', { target: 'e3', _site: 'x.com' }), 'Clicking on x.com')
  assert.equal(describe('browser_click', {}), 'Clicking on the page')
  for (const _label of ['a@b.co', 'order 12345', 'a/b', 'x'.repeat(31), 'sk-ant-api03-ABCDEFGHIJKLMNOP', '', 5, 'a\nb\u0001'])
    assert.equal(describe('browser_click', { _label, _site: 'x.com' }), 'Clicking on x.com', String(_label))
  assert.equal(describe('browser_type', { text: 'my secret plan', target: 'e1', _site: 'x.com' }), 'Typing on x.com')
  assert.equal(describe('chrome', { action: 'type', text: 'hunter2' }), 'Typing')
  assert.equal(describe('browser_key', { keys: ['Enter'] }), 'Pressing Enter')
  assert.equal(describe('chrome', { action: 'key', keys: 'ctrl+a' }), 'Pressing a key')
  assert.equal(describe('browser_scroll', { _site: 'x.com' }), 'Scrolling x.com')
  assert.equal(describe('chrome', { action: 'scroll' }), 'Scrolling the page')
  assert.equal(describe('browser_read_page', { _site: 'x.com' }), 'Reading x.com')
  assert.equal(describe('chrome', { action: 'get_text' }), 'Reading the page')
  assert.equal(describe('browser_switch_tab', {}), 'Switching tabs')
  assert.equal(describe('chrome', { action: 'tabs_list' }), 'Switching tabs')
  assert.equal(describe('browser_wait_for', { text: 'private' }), 'Waiting for the page')
  assert.equal(describe('browse', { task: 'find my bank balance' }), 'Browsing the web')
  assert.equal(describe('web_fetch', { url: 'https://www.a.com/p?q=1' }), 'Reading a.com')
  assert.equal(describe('web_fetch', { url: 'bad' }), 'Reading a page')
})

test('describe: computer, shell, gmail, files, garbage', () => {
  assert.equal(describe('computer', { action: 'left_click' }), 'Clicking')
  assert.equal(describe('computer', { action: 'type_element' }), 'Typing')
  assert.equal(describe('computer', { action: 'screenshot' }), 'Taking a screenshot')
  assert.equal(describe('computer', { action: 'scroll' }), 'Scrolling')
  assert.equal(describe('computer', { action: 'wait' }), 'Using the computer')
  const sh: Record<string, string> = {
    'pnpm test': 'Running tests', 'npm run test:unit': 'Running tests', 'npx vitest run': 'Running tests', 'cd x && pytest -q': 'Running tests', 'go test ./...': 'Running tests', 'tsx --test a.ts': 'Running tests',
    'pnpm typecheck': 'Checking types', 'npx tsc --noEmit': 'Checking types', 'pnpm build': 'Building', 'cargo build': 'Building', make: 'Building', 'eslint .': 'Linting',
    'pnpm install': 'Installing packages', 'pip install x': 'Installing packages', 'git commit -m "secret"': 'Committing changes', 'git push origin x': 'Pushing changes', 'git diff': 'Checking git', 'ls -la ~/secret': 'Running a command',
  }
  for (const [command, want] of Object.entries(sh)) assert.equal(describe('box_shell', { command }), want, command)
  assert.equal(describe('host_shell', {}), 'Running a command')
  assert.equal(describe('gmail_search', { q: 'invoice' }), 'Searching inbox')
  assert.equal(describe('gmail_read', {}), 'Reading an email')
  assert.equal(describe('messages_read', {}), 'Reading an email')
  assert.equal(describe('file_read', { path: '/etc/passwd' }), 'Reading a file')
  for (const [n, i] of [['mystery', {}], ['chrome', null], ['chrome', 'x'], ['browser_click', 5]] as [string, unknown][]) assert.ok(!/[/\\]/.test(describe(n, i)))
  assert.equal(describe('mystery', 'garbage'), 'Thinking')
  assert.equal(describe('web_fetch', undefined), 'Reading a page')
})

test('clip: one line, word boundary, no ellipsis', () => {
  assert.equal(clip('Opening flights.google.com'), 'Opening flights.google.com')
  assert.equal(clip('first line here\nsecond'), 'first line here')
  assert.equal(clip('aaaa  bbbb cccc dddd', 12), 'aaaa bbbb')
  assert.equal(clip('x'.repeat(100), 10), 'x'.repeat(10))
  assert.equal(clip('Reading the report, then more words follow', 22), 'Reading the report')
  assert.ok(!/…|\.\.\./.test(clip('word '.repeat(50))) && clip('word '.repeat(50)).length <= 60)
  assert.equal(clip('   '), '')
})

test('narrator: approval pending shows waiting, holds summaries, restores the label', async () => {
  const { n, lines } = rig(async () => 'Summary line')
  n.tool('a', 'e1', 'browser_click', { _label: 'Search' })
  n.approval('a', 'ap1', true)
  assert.deepEqual(lines, ['Clicking Search', 'Waiting for your approval'])
  await sleep(120)
  assert.ok(!lines.includes('Summary line'))
  n.approval('a', 'ap1', false)
  assert.equal(lines.at(-1), 'Clicking Search')
  const n0 = lines.length
  n.approval('a', 'other', false) // unknown / auto-approved: nothing new
  assert.equal(lines.length, n0)
  n.end('a')
})

test('narrator: dedupes by entry id, so repeated tool-use ids from browse steps all publish', () => {
  const { n, lines } = rig(async () => undefined)
  n.tool('a', 'entry1', 'browser_navigate', { url: 'https://a.com' })
  n.tool('a', 'entry2', 'browser_navigate', { url: 'https://b.com' })
  n.tool('a', 'entry2', 'browser_navigate', { url: 'https://b.com' })
  assert.deepEqual(lines, ['Opening a.com', 'Opening b.com'])
  n.end('a')
})

test('a model summary line is scrubbed before it is published', async () => {
  const { n, lines } = rig(async () => 'Calling with Bearer abc123def456ghi789')
  n.tool('a', 't1', 'calendar_list', {})
  assert.equal(lines[0], 'Reading your calendar')
  await sleep(80)
  assert.ok(lines.some((l) => l?.includes('Bearer [hidden]')) && !lines.some((l) => l?.includes('abc123')))
})

test('a finished tool clears its phrase after a short hold, so a slow model reads as Thinking', async () => {
  const lines: (string | null)[] = []
  const n = new Narrator({ throttleMs: 10_000, clearMs: 30, publish: (_a, l) => lines.push(l), summarize: async () => undefined })
  n.tool('a', 'e1', 'calendar_list', {}, 'running')
  assert.equal(lines.length, 1)
  n.tool('a', 'e1', 'calendar_list', {}, 'done') // the same entry, updated
  assert.equal(lines.length, 1) // held, not cleared at once
  await sleep(60)
  assert.deepEqual(lines.slice(1), [null])
  n.stop()
})

test('fast sequential tools never flicker to the empty line between phrases', async () => {
  const lines: (string | null)[] = []
  const n = new Narrator({ throttleMs: 10_000, clearMs: 30, publish: (_a, l) => lines.push(l), summarize: async () => undefined })
  for (let i = 0; i < 5; i++) {
    n.tool('a', `e${i}`, i % 2 ? 'file_read' : 'web_search', {}, 'running')
    n.tool('a', `e${i}`, i % 2 ? 'file_read' : 'web_search', {}, 'done')
    await sleep(5)
  }
  assert.ok(!lines.includes(null), JSON.stringify(lines))
  n.stop()
})

test('a later summary or approval line is not cleared by an earlier tool ending', async () => {
  const lines: (string | null)[] = []
  const n = new Narrator({ throttleMs: 5, clearMs: 40, publish: (_a, l) => lines.push(l), summarize: async () => 'Checking the invoice totals' })
  n.tool('a', 'e1', 'web_search', {}, 'running')
  n.tool('a', 'e1', 'web_search', {}, 'done')
  await sleep(25) // the summary lands inside the hold
  await sleep(60)
  assert.equal(lines.at(-1), 'Checking the invoice totals')
  assert.ok(!lines.includes(null))
  n.stop()
})
