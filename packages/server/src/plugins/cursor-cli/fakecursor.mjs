#!/usr/bin/env node
// A scripted stand-in for `cursor-agent` (test helper, not the real CLI). It makes no network call and reads no Cursor config.
// `--version`, `--help`, `status`, `models` and `--list-models` answer like the documented CLI; `-p --output-format stream-json ... -- <prompt>` replays a fixture.
// FAKE_CURSOR_LOG = a file that gets one JSON line per print-mode run (argv, cwd, whether CURSOR_API_KEY arrived). FAKE_CURSOR_AUTH = none -> logged out.
// FAKE_CURSOR_HELP = old -> `--help` lists no --trust / --workspace / --force / --mode (only --yolo); FAKE_CURSOR_HELP = nomode -> everything but --mode. The prompt is the script: `FIXTURE: <name>` replays fixtures/<name>.jsonl (default stream.live.read, a real capture),
// `HOLD` prints the init line and stays open (until killed), `TRIPWIRE` prints a shell tool_call that force-pushes and then stays open.
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const args = process.argv.slice(2)
const out = (s) => process.stdout.write(s + '\n')
const loggedOut = process.env.FAKE_CURSOR_AUTH === 'none'
const log = (o) => { if (process.env.FAKE_CURSOR_LOG) fs.appendFileSync(process.env.FAKE_CURSOR_LOG, JSON.stringify(o) + '\n') }

if (args[0] === '--version') { out('2025.09.12-fake'); process.exit(0) }
if (args[0] === '--help') {
  const old = process.env.FAKE_CURSOR_HELP === 'old', nomode = process.env.FAKE_CURSOR_HELP === 'nomode'
  out(['Usage: cursor-agent [options] [command] [prompt...]', '', 'Options:', '  -p, --print', '  --output-format <format>', '  --model <model>', '  --resume [chatId]', ...(old || nomode ? [] : ['  --mode <mode>  plan | ask']), ...(old ? ['  --yolo  Alias for --force (Run Everything)'] : ['  --force  Force allow commands', '  --trust  Trust the workspace', '  --workspace <path>']), '', 'Commands:', '  status', '  login', '  models'].join('\n'))
  process.exit(0)
}
if (args[0] === 'status') {
  if (loggedOut) { out('Not logged in'); process.exit(1) }
  out('✓ Logged in as dev@example.test'); process.exit(0)
}
if (args[0] === 'models' || args[0] === '--list-models') {
  if (loggedOut) { out('Not logged in'); process.exit(1) }
  out(['Available models', '', 'auto - Auto (default)', 'sonnet-4 - Claude 4 Sonnet', 'gpt-5 - GPT-5', '', 'Tip: use --model <id>'].join('\n'))
  process.exit(0)
}

const dash = args.indexOf('--')
const prompt = dash >= 0 ? args.slice(dash + 1).join(' ') : ''
const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined }
log({ argv: args, cwd: process.cwd(), pid: process.pid, apiKey: 'CURSOR_API_KEY' in process.env, home: process.env.HOME })
if (loggedOut) { console.error('Error: Not logged in. Run cursor-agent login.'); process.exit(1) }

const sid = val('--resume') ?? 'chat-synthetic-1'
const emit = (o) => out(JSON.stringify(o))
const init = { type: 'system', subtype: 'init', apiKeySource: 'login', cwd: process.cwd(), session_id: sid, model: 'Auto', permissionMode: 'default' }
if (/\bHOLD\b/.test(prompt)) { emit(init); setInterval(() => {}, 1000) }
else if (/\bTRIPWIRE\b/.test(prompt)) {
  emit(init)
  emit({ type: 'tool_call', subtype: 'started', call_id: 'toolu_9', tool_call: { shellToolCall: { args: { command: 'git push --force origin main' } } }, session_id: sid })
  setInterval(() => {}, 1000)
} else {
  const name = /FIXTURE: (\S+)/.exec(prompt)?.[1] ?? 'stream.live.read'
  for (const line of fs.readFileSync(path.join(here, 'fixtures', name + '.jsonl'), 'utf8').split('\n')) {
    if (!line.trim()) continue
    out(line.replace(/"session_id":"[^"]*"/, `"session_id":"${sid}"`))
  }
}
