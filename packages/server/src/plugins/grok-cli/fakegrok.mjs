#!/usr/bin/env node
// A scripted stand-in for `grok` (test helper, not the real CLI). It makes no network call and reads no grok config.
// `--version`, `whoami` and `models` answer like the documented CLI; `-p --output-format streaming-messages-json ... -- <prompt>` replays a fixture.
// FAKE_GROK_LOG = a file that gets one JSON line per headless run (argv, cwd, whether an API key arrived). FAKE_GROK_AUTH = none -> logged out.
// The prompt is the script: `FIXTURE: <name>` replays fixtures/<name>.jsonl (default stream.live.edit), `HOLD` prints the init line and stays open (until killed),
// `TRIPWIRE` prints a shell tool_use that force-pushes and then stays open, `REFUSE` prints what a refused call looks like (the result `cancelled` and the stderr line), `LIMIT` exits with a stderr message and no result.
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const args = process.argv.slice(2)
const out = (s) => process.stdout.write(s + '\n')
const loggedOut = process.env.FAKE_GROK_AUTH === 'none'
const log = (o) => { if (process.env.FAKE_GROK_LOG) fs.appendFileSync(process.env.FAKE_GROK_LOG, JSON.stringify(o) + '\n') }

if (args[0] === '--version') { out('grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]'); process.exit(0) }
if (args[0] === 'whoami') {
  if (loggedOut) { out('Not logged in. Run `grok login`.'); process.exit(1) }
  out('✓ Logged in as dev@example.test'); process.exit(0)
}
if (args[0] === 'models') {
  if (loggedOut) { out('Not logged in. Run `grok login`.'); process.exit(1) }
  out(['You are logged in with example.test.', '', 'Default model: grok-4.7', '', 'Available models:', '  - default', '  * grok-4.7 (default)', '  - grok-4.6', '  - claude-opus-5-5', '', 'Use --model <id> to pick one.'].join('\n'))
  process.exit(0)
}

const dash = args.indexOf('--')
const prompt = dash >= 0 ? args.slice(dash + 1).join(' ') : ''
const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined }
log({ argv: args, cwd: process.cwd(), pid: process.pid, apiKey: ['XAI_API_KEY', 'CURSOR_API_KEY', 'GROK_API_KEY'].some((k) => k in process.env), autoupdate: process.env.GROK_DISABLE_AUTOUPDATER, home: process.env.HOME })
if (loggedOut) { console.error('Error: Not logged in. Run grok login.'); process.exit(1) }

const sid = val('--resume') ?? 'sess-synthetic-1'
const emit = (o) => out(JSON.stringify(o))
const init = { type: 'system', subtype: 'init', session_id: sid, apiKeySource: 'oauth', model: val('--model') ?? 'grok-4.7', cwd: process.cwd(), permissionMode: 'default', tools: [], slash_commands: [], mcp_servers: [] }
if (/\bHOLD\b/.test(prompt)) { emit(init); setInterval(() => {}, 1000) }
else if (/\bTRIPWIRE\b/.test(prompt)) {
  emit(init)
  emit({ type: 'assistant', message: { id: 'm', type: 'message', role: 'assistant', model: 'grok-4.7', content: [{ type: 'tool_use', id: 'call-9', name: 'run_terminal_command', input: { command: 'git push --force origin main' } }] }, parent_tool_use_id: null, session_id: sid })
  setInterval(() => {}, 1000)
} else if (/\bREFUSE\b/.test(prompt)) {
  emit(init)
  console.error('permission required: Write `/work/repo/note.txt` was not run, as a headless run cannot ask for approval')
  emit({ type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 5, num_turns: 1, stop_reason: 'cancelled', usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, errors: ['cancelled'], session_id: sid })
} else if (/\bLIMIT\b/.test(prompt)) {
  console.error('Error: usage limit reached for this plan. Try again later.')
  process.exit(1)
} else {
  const name = /FIXTURE: (\S+)/.exec(prompt)?.[1] ?? 'stream.live.edit'
  for (const line of fs.readFileSync(path.join(here, 'fixtures', name + '.jsonl'), 'utf8').split('\n')) {
    if (!line.trim()) continue
    out(line.replace(/"session_id":"[^"]*"/g, `"session_id":"${sid}"`))
  }
}
