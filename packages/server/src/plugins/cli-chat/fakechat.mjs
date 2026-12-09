#!/usr/bin/env node
// A scripted stand-in for `cursor-agent` AND `grok` chat runs (test helper, not a real CLI). No network, no CLI config read.
// Point BOATHOUSE_CURSOR_BIN and BOATHOUSE_GROK_BIN at wrappers that set FAKECHAT_FLAVOR=cursor|grok (the `models` subcommand is the same word in both); without it the flavour is read from argv.
// FAKECHAT_SCRIPT = path of a JSON script { steps: Step[], usage?, help?: string[] }, FAKECHAT_OUT = path of a JSONL log the test reads, FAKECHAT_AUTH = none -> signed out.
// Step: { say } an assistant message | { call: { name, args } } an MCP tools/call to the Tabs host from the project's MCP file (the result text is logged and kept) | { sayResult } says the last call's text |
//       { resultError } a failed result | { stderr, exit } prints to stderr and exits with no result | { hang } stays open | { sleep } ms.
import fs from 'node:fs'

const args = process.argv.slice(2)
const out = process.env.FAKECHAT_OUT
const script = process.env.FAKECHAT_SCRIPT ? JSON.parse(fs.readFileSync(process.env.FAKECHAT_SCRIPT, 'utf8')) : { steps: [] }
const log = (o) => out && fs.appendFileSync(out, `${JSON.stringify(o)}\n`)
const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const grok = process.env.FAKECHAT_FLAVOR ? process.env.FAKECHAT_FLAVOR === 'grok' : args.includes('streaming-messages-json') || args[0] === 'whoami'
const signedOut = process.env.FAKECHAT_AUTH === 'none'

if (args[0] === '--version') { process.stdout.write(grok ? 'grok 2.0.15 (fake)\n' : '2026.12.02-fake\n'); process.exit(0) }
if (args[0] === '--help') {
  process.stdout.write(['Usage: cursor-agent [options]', '', 'Options:', '  -p, --print', '  --output-format <format>', '  --model <model>', '  --mode <mode>  plan | ask', '  --force  Force allow commands', '  --trust  Trust the workspace', '  --workspace <path>', ...(script.help ?? []), ''].join('\n'))
  process.exit(0)
}
if (args[0] === 'status' || args[0] === 'whoami') {
  if (signedOut) { process.stdout.write(grok ? 'Not logged in. Run `grok login`.\n' : 'Not logged in\n'); process.exit(1) }
  process.stdout.write('✓ Logged in as dev@example.test\n'); process.exit(0)
}
if (args[0] === 'models' || args[0] === '--list-models') {
  if (signedOut) { process.stdout.write('Not logged in\n'); process.exit(1) }
  process.stdout.write(grok
    ? ['You are logged in with example.test.', '', 'Default model: grok-4.7', '', 'Available models:', '  - default', '  * grok-4.7 (default)', '  - grok-4.6', ''].join('\n')
    : ['Available models', '', 'auto - Auto (default)', 'grok-4.7-high - Grok 4.7 High', 'gpt-5 - GPT-5', '', 'Tip: use --model <id>', ''].join('\n'))
  process.exit(0)
}

const dash = args.indexOf('--')
const prompt = dash >= 0 ? args.slice(dash + 1).join(' ') : ''
const keys = ['XAI_API_KEY', 'CURSOR_API_KEY', 'GROK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'SOME_SECRET', 'SOME_TOKEN']
const read = (f) => { try { return fs.readFileSync(f, 'utf8') } catch { return undefined } }
log({ ev: 'run', pid: process.pid, flavor: grok ? 'grok' : 'cursor', argv: args, cwd: process.cwd(), prompt, keys: keys.filter((k) => k in process.env), home: process.env.HOME, mcpFile: read(grok ? '.mcp.json' : '.cursor/mcp.json'), cliJson: read('.cursor/cli.json') })
if (signedOut) { process.stderr.write('Error: Not logged in. Run login.\n'); process.exit(1) }

const sid = 'sess-fake-1'
emit(grok
  ? { type: 'system', subtype: 'init', session_id: sid, apiKeySource: 'oauth', model: 'grok-4.7', cwd: process.cwd(), permissionMode: 'default', tools: [], slash_commands: [], mcp_servers: [] }
  : { type: 'system', subtype: 'init', apiKeySource: 'login', cwd: process.cwd(), session_id: sid, model: 'Auto', permissionMode: 'default' })

let session
let rid = 1
const mcp = (() => { const f = read(grok ? '.mcp.json' : '.cursor/mcp.json'); return f ? JSON.parse(f).mcpServers?.tabs : undefined })()
async function rpc(method, params, notify = false) {
  const id = notify ? undefined : ++rid
  const res = await fetch(mcp.url, {
    method: 'POST',
    headers: { authorization: mcp.headers.Authorization, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, params }),
  })
  if (!session && res.headers.get('mcp-session-id')) session = res.headers.get('mcp-session-id')
  const text = await res.text()
  if (notify) return undefined
  const msgs = res.headers.get('content-type')?.includes('event-stream') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))) : [JSON.parse(text)]
  return msgs.find((m) => m.id === id)
}

const say = (text) => emit(grok
  ? { type: 'assistant', message: { id: 'msg', type: 'message', role: 'assistant', model: 'grok-4.7', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: {} }, parent_tool_use_id: null, session_id: sid }
  : { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, session_id: sid })

let last = ''
let lastResult = ''
let ready = false
for (const step of script.steps ?? []) {
  if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep))
  if (step.hang) { log({ ev: 'hang' }); setInterval(() => {}, 1000); await new Promise(() => {}) }
  if (step.say !== undefined) { say(step.say); last = step.say }
  if (step.sayResult) { last = `${step.sayResult === true ? '' : step.sayResult}${lastResult}`; say(last) }
  if (step.call || step.calls) {
    if (!mcp) { log({ ev: 'call', skipped: true }); continue }
    if (!ready) {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fakechat', version: '1' } })
      await rpc('notifications/initialized', {}, true)
      const tl = await rpc('tools/list', {})
      log({ ev: 'tools', names: tl.result?.tools?.map((t) => t.name) })
      ready = true
    }
    // `calls` are made at once (parallel tool use); `call` is one
    const one = async (c) => {
      const r = await rpc('tools/call', { name: c.name, arguments: c.args ?? {}, _meta: { progressToken: 5 } })
      const text = (r.result?.content ?? []).map((x) => x.text ?? `[${x.type}]`).join('|')
      log({ ev: 'call', name: c.name, isError: r.result?.isError === true, text })
      return text
    }
    lastResult = (await Promise.all((step.calls ?? [step.call]).map(one))).join(' + ')
  }
  if (step.stderr) process.stderr.write(`${step.stderr}\n`)
  if (step.exit !== undefined) { log({ ev: 'exit', code: step.exit }); process.exit(step.exit) }
  if (step.resultError) {
    emit({ type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 5, num_turns: 1, result: grok ? '' : step.resultError, errors: grok ? [step.resultError] : undefined, usage: {}, session_id: sid })
    process.exit(0)
  }
}
const u = script.usage ?? { in: 120, out: 7, cacheRead: 30, cacheWrite: 0 }
emit({
  type: 'result', subtype: 'success', is_error: false, duration_ms: 5, num_turns: 1, result: last, session_id: sid,
  usage: grok ? { input_tokens: u.in, output_tokens: u.out, cache_read_input_tokens: u.cacheRead, cache_creation_input_tokens: u.cacheWrite } : { inputTokens: u.in, outputTokens: u.out, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite },
})
log({ ev: 'done' })
process.exit(0)
