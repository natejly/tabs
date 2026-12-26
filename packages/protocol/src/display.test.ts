import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APPROVAL_ALWAYS_LABEL, APPROVAL_CHAT_LABEL, SURFACE_TITLES, TOOL_SURFACES, approvalTitle, chatScopeHint, grantHint, grantName, mcpToolLabel, scrubSecrets, stepPhrase, stripInjected, toolLabel } from './index.js'

test('approvalTitle: every gated tool gets a specific title with the Bot name, no raw ids', () => {
  for (const [tool, surface] of Object.entries(TOOL_SURFACES)) {
    const t = approvalTitle({ title: SURFACE_TITLES[surface!], toolName: tool }, 'Wren')
    assert.ok(!t.includes(tool) && !t.includes('Tabs'), t)
  }
  assert.equal(approvalTitle({ title: SURFACE_TITLES.box_shell, toolName: 'box_write_file' }, 'Wren'), "Write a file on Wren's computer")
  assert.equal(approvalTitle({ title: SURFACE_TITLES.box_shell, toolName: 'box_shell' }, 'Wren'), "Run a command on Wren's computer")
  assert.equal(approvalTitle({ title: SURFACE_TITLES.box_shell }, 'Wren'), "Run a command on Wren's computer") // old card without toolName
  assert.equal(approvalTitle({ title: `${SURFACE_TITLES.box_shell}?`, toolName: 'box_write_file' }, 'Wren'), "Write a file on Wren's computer?") // server adds the ?
  assert.equal(approvalTitle({ title: 'Archive 2 emails', toolName: 'box_shell' }, 'Wren'), 'Archive 2 emails') // a tool's own title wins
  assert.equal(approvalTitle({ title: `${SURFACE_TITLES.outbound}?`, toolName: 'claude_code_start' }, 'Wren'), 'Start a Claude Code session on your computer?')
  assert.equal(approvalTitle({ title: SURFACE_TITLES.outbound, toolName: 'claude_code_steer' }, 'Wren'), 'Send a message to a Claude Code session')
  assert.equal(approvalTitle({ title: 'Claude Code: run QA command', toolName: 'claude_code_merge' }, 'Wren'), 'run QA command') // a tool's own title wins; the engine prefix moves to the card's context line
})

test('chatScopeHint / grantHint are words, not ids', () => {
  assert.equal(chatScopeHint({ toolName: 'box_write_file', chatScope: 'box_write_file' }), 'Remembers writing files for this chat only')
  assert.equal(chatScopeHint({ toolName: 'claude_code.Bash', chatScope: 'Claude Code Bash: git status*' }), 'Remembers `git status*` commands for this chat only')
  assert.ok(!grantHint({ toolName: 'host_write_file' }, 'Wren').includes('host_write_file'))
})

test('stripInjected removes msg ids and injected blocks, keeps the reply; drops an unclosed block', () => {
  assert.equal(stripInjected('<msg id="m1"/>Hi there'), 'Hi there')
  assert.equal(stripInjected('Done.<ambition>plan it</ambition> Bye'), 'Done. Bye')
  assert.equal(stripInjected('A <excerpts>Passages\n[1] x</excerpts>B'), 'A B')
  assert.equal(stripInjected('Ok\n<excerpts>Passages still stream'), 'Ok')
  assert.equal(stripInjected('  plain  '), '  plain  ')
})

test('stripInjected leaves tags in code and mid-line prose alone', () => {
  for (const t of ['wrap it in `<where>` tags', 'use <where> to say where', 'See:\n```\n<ambition>\nplan\n```\ndone', 'a `<excerpts>` b `</excerpts>` c']) assert.equal(stripInjected(t), t)
  assert.equal(stripInjected('x\n<where>room</where>\ny'), 'x\n\ny')
  assert.equal(stripInjected('a\n```\n<where>\n```\n<where>hidden'), 'a\n```\n<where>\n```')
})

test('toolLabel: human labels, unknown ids are worded', () => {
  assert.equal(toolLabel('box_write_file', { path: 'qa.txt' }), 'Wrote qa.txt')
  assert.equal(toolLabel('some_new_tool', {}), 'Some new tool')
})

test('old cursor_run and codex_run calls in a saved transcript still read as plain past tool calls', () => {
  assert.equal(toolLabel('cursor_run', { repo: '/r', prompt: 'secret brief' }), 'Cursor run')
  assert.equal(toolLabel('codex_run', { repo: '/r', prompt: 'secret brief' }), 'Codex run')
  assert.equal(stepPhrase('cursor_run'), null)
})

test('stepPhrase: plain phrases per family, null for unknown', () => {
  assert.deepEqual(stepPhrase('gcal_list_events'), { doing: 'Reading your calendar', done: 'Read your calendar' })
  assert.equal(stepPhrase('calendar_freebusy')?.doing, 'Reading your calendar')
  assert.deepEqual(stepPhrase('calendar_create'), { doing: 'Updating your calendar', done: 'Updated your calendar' })
  assert.equal(stepPhrase('gmail_send')?.doing, 'Sending an email')
  assert.equal(stepPhrase('gmail_read')?.doing, 'Reading your email')
  assert.equal(stepPhrase('vault_http')?.doing, 'Making a secure request')
  assert.equal(stepPhrase('claude_code_start')?.doing, 'Starting Claude Code')
  assert.equal(stepPhrase('web_fetch', { url: 'https://www.example.com/a?token=zzz' })?.doing, 'Reading example.com')
  assert.equal(stepPhrase('some_new_tool'), null)
  assert.equal(toolLabel('calendar_list', {}), 'Read your calendar')
  assert.equal(toolLabel('some_new_tool', {}), 'Some new tool')
})

test('privacy: no argument text reaches a plain step or a label', () => {
  const input = { query: 'divorce lawyer', body: 'Dear Sam, my password is hunter2', to: 'sam@x.com', title: 'Secret plan', command: 'curl -H "Authorization: Bearer abc.def-ghi123" https://x.io/?k=sk-abcdefghijklmnop1234', url: 'https://x.io/p?token=sk-abcdefghijklmnop1234#frag' }
  for (const n of ['gmail_send', 'calendar_create', 'web_search', 'web_fetch', 'host_shell', 'box_shell', 'vault_http', 'tasks_create']) {
    const step = JSON.stringify(stepPhrase(n, input)), label = toolLabel(n, input)
    for (const bad of ['divorce', 'hunter2', 'sam@x.com', 'Secret plan', 'abc.def-ghi123', 'sk-abcdefghijklmnop1234', 'token=', 'frag']) assert.ok(!step.includes(bad), `${n}: ${bad} in ${step}`)
    for (const bad of ['abc.def-ghi123', 'sk-abcdefghijklmnop1234', 'token=', 'frag']) assert.ok(!label.includes(bad), `${n}: ${bad} in ${label}`) // known labels may echo a query/command, scrubbed
  }
  assert.equal(toolLabel('web_fetch', { url: 'https://x.io/p?token=1#f' }), 'Fetched https://x.io/p')
  assert.equal(toolLabel('host_shell', { command: 'uname -a' }), 'Ran `uname -a`')
  assert.equal(scrubSecrets('Bearer abc123'), 'Bearer [hidden]')
})

test('grantHint keeps its wording for mapped tools (not the past-tense step)', () => {
  assert.equal(grantHint({ toolName: 'calendar_list' }, 'Wren'), 'Stops asking before calendar list, in every chat with Wren')
})

test('scrubSecrets: long paths survive, opaque keys do not', () => {
  const aws = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'
  assert.equal(scrubSecrets(`key ${aws}`), 'key [hidden]')
  assert.equal(scrubSecrets('ls /Users/someone/Desktop/projects-folder/packages/desktop/src/renderer'), 'ls /Users/someone/Desktop/projects-folder/packages/desktop/src/renderer')
  assert.equal(scrubSecrets('cd packages/desktop/src/renderer/src/components'), 'cd packages/desktop/src/renderer/src/components')
  assert.equal(scrubSecrets(`id ${'a1B2'.repeat(10)}`), 'id [hidden]')
  assert.equal(scrubSecrets(`x /${'a1B2'.repeat(10)}`), 'x /[hidden]')
})

test('scrubSecrets: key=value, flags and url credentials', () => {
  for (const [i, o] of [
    ['password=hunter2', 'password=[hidden]'], ['passwd: hunter2', 'passwd: [hidden]'], ['TOKEN=abc', 'TOKEN=[hidden]'], ['secret=abc', 'secret=[hidden]'],
    ['api_key=abc', 'api_key=[hidden]'], ['api-key: abc', 'api-key: [hidden]'], ['auth=abc', 'auth=[hidden]'], ['x_token=abc&y=1', 'x_token=[hidden]&y=1'],
    ['run --password hunter2 now', 'run --password [hidden] now'], ['--token abc', '--token [hidden]'], ['--api-key abc', '--api-key [hidden]'], ['--secret abc', '--secret [hidden]'],
    ['curl https://user:pw@example.com/x', 'curl https://[hidden]@example.com/x'],
    ['token refresh needed', 'token refresh needed'], ['the secret sauce', 'the secret sauce'],
  ] as const) assert.equal(scrubSecrets(i), o, i)
})

test('stepPhrase: corrected families', () => {
  const d = (n: string) => stepPhrase(n)?.done
  assert.equal(d('file_delete'), 'Deleted a file'); assert.equal(d('file_move'), 'Moved a file')
  assert.deepEqual([stepPhrase('canvas_delete')?.doing, d('canvas_delete'), d('canvas_edit')], ['Deleting a canvas', 'Deleted a canvas', 'Updated a canvas'])
  assert.equal(d('routine_list'), 'Checked your routines'); assert.equal(d('routine_delete'), 'Removed a routine'); assert.equal(d('routine_report'), 'Reported back')
  assert.equal(d('claude_code_stop'), 'Stopped Claude Code'); assert.equal(d('claude_code_merge'), "Merged Claude Code's changes")
  assert.deepEqual([stepPhrase('claude_code_wait')?.doing, d('claude_code_wait'), d('claude_code_status')], ['Waiting on Claude Code', 'Waited on Claude Code', 'Checked on Claude Code'])
  assert.equal(d('conversation_read'), 'Read a past conversation'); assert.equal(d('reply_to'), 'Replied to a message'); assert.equal(d('request_handoff'), 'Asked you to take over')
})

test('the two Always labels are the owner-facing words on every surface', () => {
  assert.equal(APPROVAL_ALWAYS_LABEL, 'Always allow')
  assert.equal(APPROVAL_CHAT_LABEL, 'Allow for this chat')
})

test('browser surface title names the Tabs browser, not Chrome', () => {
  assert.ok(!/chrome/i.test(SURFACE_TITLES.browser), SURFACE_TITLES.browser)
  assert.equal(approvalTitle({ title: 'Act in your Chrome' }, 'Wren'), 'Act in your Chrome') // old stored card still readable
})

test('mcpToolLabel: Tabs session tools in plain verbs, other MCP tools as "<words> (<server>)", non-MCP names untouched', () => {
  const want: Record<string, string> = { delegate_task: 'Start a helper', task_status: 'Check helpers', task_send: 'Message a helper', task_cancel: 'Stop a helper', list_engines: 'List coding engines' }
  for (const [tool, label] of Object.entries(want)) assert.equal(mcpToolLabel(`mcp__boathouse__${tool}`), label)
  assert.equal(mcpToolLabel('mcp__boathouse__boathouse_browser'), 'Use the browser')
  assert.equal(mcpToolLabel('mcp__github__create_issue'), 'Create issue (github)')
  assert.equal(mcpToolLabel('mcp__my-server__list_things'), 'List things (my server)')
  assert.equal(mcpToolLabel('delegate_task'), undefined)
  assert.equal(mcpToolLabel('Bash'), undefined)
  assert.equal(toolLabel('mcp__boathouse__delegate_task', {}), 'Start a helper')
  assert.ok(!/mcp/i.test(toolLabel('mcp__github__create_issue', {})))
})

test('scrubSecrets: ordinary paths and file names are never hidden, however long a segment is', () => {
  const uuid = '3f9a8c1e-4b2d-4c7a-9e51-0a1b2c3d4e5c'
  const cmd = `soffice --headless --convert-to pdf --outdir /tmp/econpdf "/Users/natejly/.boathouse/library/${uuid}/Econ Memo Final Draft.docx" "/Users/natejly/.boathouse/library/${uuid}/deck.pptx"`
  assert.equal(scrubSecrets(cmd), cmd)
  for (const p of [
    `cat ~/Documents/${'a'.repeat(50)}/notes.txt`, `open ./${uuid}/x`, `ls ../${uuid}-backup/`, `file=/var/tmp/${uuid}/x`, `'/Users/x/Quarterly_Financial_Results_Summary_FY2026_Final_v3'`,
    'open Quarterly_Financial_Results_Summary_FY2026_Final_Draft.pdf', `docs/${uuid}/Quarterly_Financial_Results.xlsx`, `/Users/x/${'b'.repeat(40)}.docx`,
  ]) assert.equal(scrubSecrets(p), p, p)
  // it also holds inside the JSON shown on a tool card
  const json = JSON.stringify({ command: cmd }, null, 2)
  assert.equal(scrubSecrets(json), json)
})

test('scrubSecrets: real secrets are still hidden next to and inside paths', () => {
  assert.equal(scrubSecrets('curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345"'), 'curl -H "Authorization: Bearer [hidden]"')
  assert.equal(scrubSecrets('API_TOKEN=abcdefghijklmnop run.sh'), 'API_TOKEN=[hidden] run.sh')
  assert.equal(scrubSecrets('export OPENAI_KEY=sk-abcdefghijklmnopqrstuvwxyz0123'), 'export OPENAI_KEY=[hidden]')
  assert.equal(scrubSecrets('aws AKIAIOSFODNN7EXAMPLE'), 'aws [hidden]')
  assert.equal(scrubSecrets('ghp_abcdefghijklmnopqrstuvwxyz0123456789'), '[hidden]')
  assert.equal(scrubSecrets('cp /Users/x/sk-abcdefghijklmnopqrstuvwxyz0123/f /tmp'), 'cp /Users/x/[hidden]/f /tmp') // a key used as a folder name is still a key
  assert.equal(scrubSecrets('key AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd'), 'key [hidden]') // a bare opaque token
  assert.equal(scrubSecrets('/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd'), '/[hidden]') // a lone slash-led token is not a path
  assert.equal(scrubSecrets('postgres://user:hunter2@db.example.com/x'), 'postgres://[hidden]@db.example.com/x')
})

test('approvalTitleMsg: fixed titles carry a template and the Bot as an argument; the English fill matches approvalTitle', async () => {
  const { approvalTitleMsg, fillMsg, msgOf } = await import('./display.js')
  const m = approvalTitleMsg({ title: SURFACE_TITLES.box_shell, toolName: 'box_write_file' }, 'Wren')
  assert.deepEqual(m, { id: "Write a file on {bot}'s computer", args: { bot: 'Wren' } })
  assert.equal(fillMsg(m), "Write a file on Wren's computer")
  assert.deepEqual(approvalTitleMsg({ title: 'Archive 2 emails: now' }, 'Wren'), { id: 'Archive 2 emails: now' }) // a title a tool wrote is its own id
  assert.equal(fillMsg(msgOf('{a} and {b}', { a: 1 })), '1 and {b}')
})

test('"Always allow" names only what the one granted tool does, on the card and in the Bot\'s list', () => {
  assert.equal(grantHint({ toolName: 'box_edit_file' }, 'Wren'), 'Stops asking before editing files, in every chat with Wren')
  assert.equal(grantHint({ toolName: 'memory_note' }, 'Wren'), 'Stops asking before memory note, in every chat with Wren')
  assert.equal(grantName('box_shell'), 'Running commands on its computer')
  assert.equal(grantName('host_shell'), 'Running commands on your computer')
  assert.equal(grantName('box_edit_file'), 'Editing files')
  assert.equal(grantName('gmail_send'), 'Gmail send')
})
