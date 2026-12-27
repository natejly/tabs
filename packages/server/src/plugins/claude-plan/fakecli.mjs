#!/usr/bin/env node
// Scripted stand-in for the `claude` binary, for tests. Speaks the stream-json protocol the Claude plan backend relies on and calls its MCP
// endpoint over HTTP like the real CLI. FAKECLI_SCRIPT = path to a JSON script, FAKECLI_OUT = path of a JSONL log the test reads.
// Script: { init?: {...overrides}, noMcp?, auth?: {...}, review?: {...}, modelUsage?: what each turn's result says per model, turns: Step[][] }; each stdin user line plays the next turn (the last repeats).
// review: { out?, raw?, extra?, exit?, hang?, ignoreTerm? }; hang = stay alive after stdin ends and never answer (logs review-hang), ignoreTerm = also ignore SIGTERM.
// Step: { model?: the model message_start says answered, hold?: ms to stall mid-message (interruptible by a stream-json control_request interrupt), partial?: text streamed before the stall, blocks: [{type:'text',text}|{type:'thinking',text}|{type:'tool_use',id,name,input,callAs?}], stop?, usage?, rate?, authFail?, resultError?, result?: more fields of that failed result, exit?, delayCallMs?, probe? }
import fs from 'node:fs'
import http from 'node:http'
import readline from 'node:readline'

const args = process.argv.slice(2)
const script = JSON.parse(fs.readFileSync(process.env.FAKECLI_SCRIPT, 'utf8'))
const out = process.env.FAKECLI_OUT
const log = (o) => out && fs.appendFileSync(out, `${JSON.stringify(o)}\n`)
const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const arg = (n) => args[args.indexOf(n) + 1]

if (args[0] === 'auth' && args[1] === 'login') {
  // login: { url?, needsCode?, code?, exit?, signIn? }; signIn flips auth.loggedIn in the script file (the status check reads it) before a clean exit
  const l = script.login ?? {}
  log({ ev: 'login', argv: args, envKeys: Object.keys(process.env), configDir: process.env.CLAUDE_CONFIG_DIR })
  const finish = () => {
    if (l.signIn !== false && (l.exit ?? 0) === 0) {
      fs.writeFileSync(process.env.FAKECLI_SCRIPT, JSON.stringify({ ...script, auth: { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' } }))
    }
    process.exit(l.exit ?? 0)
  }
  process.stdout.write(`Opening browser to authorize...\n${l.pre ? `See ${l.pre} for help.\n` : ''}If your browser didn't open automatically, copy this URL manually:\n${l.url ?? 'https://claude.ai/oauth/authorize?x=1'}\n`)
  if (l.needsCode) {
    process.stdout.write('Paste code here if prompted > ')
    readline.createInterface({ input: process.stdin }).once('line', (line) => { log({ ev: 'login-code', code: line }); if (line === l.code) finish(); else process.exit(1) })
  } else if (!l.hang) setTimeout(finish, l.delayMs ?? 50)
  if (l.ignoreTerm) process.on('SIGTERM', () => {})
  await new Promise(() => {}) // the timers above end the process
}
if (args[0] === 'auth') {
  log({ ev: 'status', argv: args, configDir: process.env.CLAUDE_CONFIG_DIR })
  if (script.authRaw !== undefined) { process.stdout.write(script.authRaw); process.exit(1) } // authRaw: print this text (no JSON) and exit 1, like a timed-out or crashed status run
  const a = script.auth ?? { loggedIn: false, authMethod: 'none' }
  process.stdout.write(JSON.stringify(a))
  process.exit(a.loggedIn ? 0 : 1)
}
if (args[0] === '--version') { process.stdout.write('9.9.9 (Claude Code)\n'); process.exit(0) }

log({ ev: 'start', pid: process.pid, argv: args, envKeys: Object.keys(process.env), cwd: process.cwd() })

if (arg('--tools') === 'WebSearch') {
  // search mode: { search: { links: [{title,url}], text, error? } }
  let prompt = ''
  process.stdin.on('data', (d) => (prompt += d))
  process.stdin.on('end', () => {
    log({ ev: 'search', pid: process.pid, prompt })
    const s = script.search ?? {}
    emit({ type: 'system', subtype: 'init', tools: ['WebSearch'] })
    emit({ type: 'user', message: { role: 'user', content: [] }, tool_use_result: { query: prompt, results: [{ tool_use_id: 'x', content: s.links ?? [] }, 'note'] } })
    emit({ type: 'result', is_error: !!s.error, result: s.error ?? s.text ?? '' })
    process.exit(s.error ? 1 : 0)
  })
} else if (args.includes('--output-format') && arg('--output-format') === 'json') {
  // review mode
  let prompt = ''
  process.stdin.on('data', (d) => (prompt += d))
  process.stdin.on('end', () => {
    log({ ev: 'review', pid: process.pid, prompt, hasMcp: args.includes('--mcp-config') })
    const r = script.review ?? {}
    if (r.ignoreTerm) process.on('SIGTERM', () => {})
    if (r.hang || r.ignoreTerm) { log({ ev: 'review-hang' }); setInterval(() => {}, 1000); return }
    process.stdout.write(JSON.stringify(r.raw ?? { type: 'result', is_error: false, result: '', structured_output: r.out ?? { verdict: 'allow' }, usage: { input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 }, ...r.extra }))
    process.exit(r.exit ?? 0)
  })
} else main()

function main() {
  const cfg = args.includes('--mcp-config') && !script.noMcp ? JSON.parse(fs.readFileSync(arg('--mcp-config'), 'utf8')).mcpServers.boathouse : undefined
  let sid
  let rid = 1
  async function rpc(method, params, notify = false, o = {}) {
    const id = notify ? undefined : ++rid
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: { authorization: o.auth ?? cfg.headers.Authorization, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sid ? { 'mcp-session-id': sid, 'mcp-protocol-version': '2025-06-18' } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, params }),
    })
    if (!sid && res.headers.get('mcp-session-id')) sid = res.headers.get('mcp-session-id')
    if (notify) { await res.text(); return res.status }
    const text = await res.text()
    if (!res.ok) return { httpStatus: res.status }
    const msgs = res.headers.get('content-type')?.includes('event-stream') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))) : [JSON.parse(text)]
    return msgs.find((m) => m.id === id)
  }
  const rawProbe = (headers) => new Promise((resolve) => {
    const u = new URL(cfg.url)
    const req = http.request({ host: '127.0.0.1', port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, (res) => { res.resume(); resolve(res.statusCode) })
    req.on('error', () => resolve(0))
    req.end(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }))
  })

  const ready = (async () => {
    if (!cfg) return
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fakecli', version: '1' } })
    await rpc('notifications/initialized', {}, true)
    const tl = await rpc('tools/list', {})
    log({ ev: 'mcp_ready', server: init.result?.serverInfo?.name, tools: tl.result?.tools?.map((t) => t.name) })
  })()

  const initEv = () => ({
    type: 'system', subtype: 'init', tools: ['mcp__boathouse__echo'], mcp_servers: [{ name: 'boathouse', status: 'connected' }], permissionMode: 'default', apiKeySource: 'none', slash_commands: [], skills: [], plugins: [{ name: 'a@builtin' }], ...script.init,
  })
  const se = (event) => emit({ type: 'stream_event', event })

  async function playMessage(step, n) {
    se({ type: 'message_start', message: { id: `msg_${n}`, ...(step.model ? { model: step.model } : {}), usage: { input_tokens: 5, output_tokens: 1, ...step.usage0 } } })
    if (step.hold) {
      if (step.partial) { se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: step.partial } }) }
      await new Promise((r) => { wake = r; setTimeout(r, step.hold) })
      wake = undefined
      if (interrupted) { interrupted = false; return 'interrupted' }
    }
    step.blocks.forEach((b, i) => {
      if (b.type === 'text') { se({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }); se({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } }) }
      else if (b.type === 'thinking') { se({ type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '', signature: '' } }); se({ type: 'content_block_delta', index: i, delta: { type: 'thinking_delta', thinking: b.text } }); se({ type: 'content_block_delta', index: i, delta: { type: 'signature_delta', signature: 'SIG' } }) }
      else if (b.type === 'tool_use') {
        se({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: b.id, name: `mcp__boathouse__${b.name}`, input: {} } })
        const j = JSON.stringify(b.input ?? {})
        for (let k = 0; k < j.length; k += 5) se({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: j.slice(k, k + 5) } })
      } else if (b.type === 'raw_tool_use') se({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } })
      se({ type: 'content_block_stop', index: i })
      emit({ type: 'assistant', message: { content: [b] } })
    })
    se({ type: 'message_delta', delta: { stop_reason: step.stop ?? (step.blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn') }, usage: { input_tokens: 9, output_tokens: 4, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, ...step.usage } })
    se({ type: 'message_stop' })
    if (step.rate) emit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1900000000, rateLimitType: 'five_hour', isUsingOverage: false, overageStatus: 'none', ...step.rate } })
    if (step.probe) {
      const H = { bad: { authorization: 'Bearer wrong' }, none: {}, host: { authorization: cfg.headers.Authorization, host: 'evil.test' }, ok: { authorization: cfg.headers.Authorization } }
      log({ ev: 'probe', results: await Promise.all(step.probe.map((p) => rawProbe(H[p]))) })
    }
    for (const f of step.forge ?? []) {
      const r = await rpc('tools/call', { name: f.name, arguments: f.input ?? {}, _meta: { ...(f.noMeta ? {} : { 'claudecode/toolUseId': f.id }), progressToken: 8 } })
      log({ ev: 'forge', id: f.id, isError: r.result?.isError === true, text: r.result?.content?.map((x) => x.text).join('|') })
    }
    for (const p of step.prompts ?? []) {
      const r = await rpc('tools/call', { name: 'boathouse_permission_filter', arguments: { tool_name: p.tool_name, input: p.input ?? {}, tool_use_id: 'x' } })
      log({ ev: 'prompt', tool: p.tool_name, result: r.result?.content?.[0]?.text })
    }
    if (step.delayCallMs) await new Promise((r) => setTimeout(r, step.delayCallMs))
    for (const b of step.blocks.filter((x) => x.type === 'tool_use')) {
      if (!cfg) break
      const c = { id: b.id, name: b.name, input: b.input ?? {}, ...b.callAs }
      const pn = b.promptName ?? `mcp__boathouse__${c.name}`
      if (!b.noPrompt) {
        const r = await rpc('tools/call', { name: 'boathouse_permission_filter', arguments: { tool_name: pn, input: c.input, tool_use_id: c.id } })
        log({ ev: 'prompt', tool: pn, result: r.result?.content?.[0]?.text })
        if (b.promptOnly) continue
      }
      for (let rep = 0; rep < (b.repeat ?? 1); rep++) {
        const r = await rpc('tools/call', { name: c.name, arguments: c.input, _meta: { ...(c.noMeta ? {} : { 'claudecode/toolUseId': c.id }), progressToken: 7 } })
        log({ ev: 'call', id: c.id, name: c.name, http: r.httpStatus, isError: r.result?.isError === true, text: r.result?.content?.map((x) => x.text ?? `[${x.type}]`).join('|'), types: r.result?.content?.map((x) => x.type) })
      }
      emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: b.id, content: 'echo' }] } })
    }
  }

  let turn = -1
  let wake
  let interrupted = false
  const q = []
  let busy = false
  async function drain() {
    if (busy) return
    busy = true
    while (q.length) {
      const line = q.shift()
      await ready
      // turns are numbered across respawns: the script is one sequence of user lines, whichever process receives them
      turn = out && fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter((l) => l.includes('"ev":"stdin"')).length : turn + 1
      log({ ev: 'stdin', content: line.message?.content })
      const steps = script.turns[Math.min(turn, script.turns.length - 1)]
      emit(initEv())
      let n = 0
      let errored = false
      for (const step of steps) {
        if (step.exit) { log({ ev: 'exit' }); process.exit(step.code ?? 0) }
        if (step.hang) await new Promise(() => {})
        if (step.authFail) { emit({ type: 'assistant', error: 'authentication_failed', message: { content: [] } }); emit({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }); errored = true; break }
        if (step.resultError) { emit({ type: 'result', subtype: 'error', is_error: true, result: step.resultError, ...step.result }); errored = true; break }
        if (await playMessage(step, ++n) === 'interrupted') { emit({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'interrupted' }); errored = true; break }
      }
      if (!errored) emit({ type: 'result', subtype: 'success', is_error: false, result: 'done', num_turns: n, permission_denials: [], ...(script.modelUsage ? { modelUsage: script.modelUsage } : {}) })
    }
    busy = false
  }
  readline.createInterface({ input: process.stdin }).on('line', (l) => {
    let j
    try { j = JSON.parse(l) } catch { return }
    if (j.type === 'control_request') {
      log({ ev: 'control', request: j })
      if (j.request?.subtype === 'interrupt' && wake) { interrupted = true; wake() }
      emit({ type: 'control_response', response: { subtype: 'success', request_id: j.request_id, response: j.request?.subtype === 'get_usage' ? (script.usage ?? {}) : j.request?.subtype === 'initialize' ? { models: script.models ?? [] } : {} } })
      return
    }
    if (j.type !== 'user') return
    q.push(j)
    void drain()
  }).on('close', () => { log({ ev: 'stdin_closed' }); if (!script.stubborn) process.exit(0) })
  if (script.stubborn) setInterval(() => {}, 1000) // ignores every polite stop; only SIGKILL ends it
  process.on('SIGINT', () => { log({ ev: 'sigint' }); if (!script.stubborn) setTimeout(() => process.exit(130), 400) })
  process.on('SIGTERM', () => { log({ ev: 'sigterm' }); if (!script.stubborn) process.exit(143) })
}
