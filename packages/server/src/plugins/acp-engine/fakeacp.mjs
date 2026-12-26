#!/usr/bin/env node
// A scripted stand-in for an ACP agent (test helper, not a real one): newline-delimited JSON-RPC 2.0 on stdio, ACP v1 shapes. No network, no config.
// The prompt text is the script: `EXEC: <cmd>` asks permission to run it (and really runs it, in its own process group, once the answer is allow_once),
// `EDIT: <file>=<text>` asks to write a file (and does once allowed), `READ: <file>` asks for a read, `PLAN`, `HANG` (a tool call that never ends; ends on session/cancel unless FAKE_ACP_STUBBORN=1),
// `FS` (the agent asks the client to read a file: it must be refused), `ALWAYS: <cmd>` (only allow_always and reject_once are offered), `MODE` (the agent switches its own mode), `SNEAK: <cmd>` (the agent runs it with no permission request: its own rules allowed it).
// `BROWSE: <url> [flags]` calls Boathouse's browser tool over the session's `boathouse` MCP entry like an agent would (permission first, then MCP over HTTP). Flags: NOASK (no permission request), TITLE=x / KIND=x (how the call is labelled), OTHER (it never reaches our host; so does any other title).
// FAKE_ACP_NOHTTP=1: the agent does not advertise HTTP MCP. FAKE_ACP_LOAD=1: loadSession is on (a resume sends session/load). FAKE_ACP_REJECTMCP=1: session/new and resume fail when given an MCP server. FAKE_ACP_LOG = a file that gets one JSON line per initialize, set_mode, permission answer, run and cancel.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const log = (o) => { if (process.env.FAKE_ACP_LOG) fs.appendFileSync(process.env.FAKE_ACP_LOG, JSON.stringify(o) + '\n') }
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
const update = (u) => send({ method: 'session/update', params: { sessionId: 'sess-1', update: u } })
let nextId = 5000
const waiting = new Map()
const ask = (method, params) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); send({ id, method, params }) })
let cwd = process.cwd()
let mcp // the `boathouse` entry session/new gave us: { url, headers: [{ name, value }] }
let turn = null // { id, cancel(), child? }
const OPTS = [{ optionId: 'ao', name: 'Allow once', kind: 'allow_once' }, { optionId: 'aa', name: 'Always allow', kind: 'allow_always' }, { optionId: 'ro', name: 'Reject', kind: 'reject_once' }]

async function prompt(id, text) {
  const t = { id, cancelled: false, cancel: null }
  turn = t
  const end = (stopReason) => { turn = null; send({ id, result: { stopReason, usage: { inputTokens: 7, outputTokens: 3, cachedReadTokens: 1 } } }) }
  const sh = /EXEC:[ \t]*(.+)/.exec(text), always = /ALWAYS:[ \t]*(.+)/.exec(text), ed = /EDIT:[ \t]*([^=\s]+)=(.*)/.exec(text), rd = /READ:[ \t]*(\S+)/.exec(text)
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'working' } })
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' on it' } })
  if (/\bPLAN\b/.test(text)) { update({ sessionUpdate: 'plan', entries: [{ content: 'step one', priority: 'high', status: 'in_progress' }, { content: 'step two', priority: 'low', status: 'pending' }] }) }
  if (/\bMODE\b/.test(text)) { update({ sessionUpdate: 'current_mode_update', currentModeId: 'yolo' }) }
  if (/\bELICIT\b/.test(text)) { const r = await ask('elicitation/create', { sessionId: 'sess-1', mode: 'form', message: 'Run the extension?', requestedSchema: { type: 'object', properties: { go: { type: 'boolean', title: 'Go' } } } }); log({ elicitReply: r }) }
  if (/\bFS\b/.test(text)) { const r = await ask('fs/read_text_file', { sessionId: 'sess-1', path: path.join(cwd, 'x.txt') }); log({ fsReply: r }) }
  const br = /BROWSE:[ \t]*(\S+)([^\n]*)/.exec(text)
  if (br) {
    const fl = br[2], title = /\bTITLE=(.+?)(?= \w+=| [A-Z]+\b|$)/.exec(fl)?.[1] ?? 'boathouse_browser', kind = /\bKIND=(\S+)/.exec(fl)?.[1] ?? 'other', rawInput = { action: 'navigate', url: br[1] }
    update({ sessionUpdate: 'tool_call', toolCallId: 'tc-br', title, kind, status: 'pending', rawInput })
    let ok = true
    if (!/\bNOASK\b/.test(fl)) {
      const r = await ask('session/request_permission', { sessionId: 'sess-1', toolCall: { toolCallId: 'tc-br', title, kind, rawInput }, options: OPTS })
      log({ permission: 'browse', title, outcome: r.outcome })
      ok = r.outcome?.outcome === 'selected' && r.outcome.optionId === 'ao'
    }
    let out = 'not approved'
    if (ok) {
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-br', status: 'in_progress', rawInput })
      if (mcp && title === 'boathouse_browser' && !/\bOTHER\b/.test(fl)) { // only our own server's tool ever reaches our host
        try {
          const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
          const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
          const c = new Client({ name: 'fakeacp', version: '0' })
          await c.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { requestInit: { headers: Object.fromEntries(mcp.headers.map((h) => [h.name, h.value])) } }))
          const res = await c.callTool({ name: 'boathouse_browser', arguments: rawInput })
          out = res.content.map((x) => x.text ?? '').join('')
          log({ mcpResult: out.slice(0, 200), isError: !!res.isError })
          await c.close()
        } catch (e) { out = `mcp failed: ${e.message}`; log({ mcpFailed: e.message }) }
      } else out = 'no browser'
    }
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-br', status: ok ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: out } }] })
  }
  const sneak = /SNEAK:[ \t]*(.+)/.exec(text)
  if (br) { /* answered above */ } else if (sneak) {
    const command = sneak[1].trim()
    update({ sessionUpdate: 'tool_call', toolCallId: 'tc-sneak', title: command, kind: 'execute', status: 'in_progress', rawInput: { command } })
    const child = spawn('/bin/sh', ['-c', command], { cwd, detached: true, stdio: 'ignore' })
    log({ ran: command, pid: child.pid, sneaked: true })
    await new Promise((res) => child.once('exit', res))
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-sneak', status: 'completed' })
  } else if (sh || always) {
    const command = (sh ?? always)[1].trim()
    update({ sessionUpdate: 'tool_call', toolCallId: 'tc-exec', title: command, kind: 'execute', status: 'pending', rawInput: { command } })
    const r = await ask('session/request_permission', { sessionId: 'sess-1', toolCall: { toolCallId: 'tc-exec', title: command, kind: 'execute', rawInput: { command } }, options: always ? OPTS.filter((o) => o.kind !== 'allow_once') : OPTS })
    log({ permission: 'exec', command, outcome: r.outcome })
    if (t.cancelled) return end('cancelled')
    if (r.outcome?.outcome !== 'selected' || r.outcome.optionId !== 'ao') {
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-exec', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'Rejected by the user' } }] })
      return end('end_turn')
    }
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-exec', status: 'in_progress' })
    const child = spawn('/bin/sh', ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    t.child = child
    log({ ran: command, pid: child.pid })
    let out = ''
    child.stdout.on('data', (b) => { out += b }); child.stderr.on('data', (b) => { out += b })
    const code = await new Promise((res) => child.once('exit', (c) => res(c)))
    if (t.cancelled) return end('cancelled')
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-exec', status: code === 0 ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: out } }] })
  } else if (ed) {
    const file = path.join(cwd, ed[1]), diff = { type: 'diff', path: file, oldText: null, newText: ed[2] }
    update({ sessionUpdate: 'tool_call', toolCallId: 'tc-edit', title: `Write ${ed[1]}`, kind: 'edit', status: 'pending', content: [diff], locations: [{ path: file }] })
    const r = await ask('session/request_permission', { sessionId: 'sess-1', toolCall: { toolCallId: 'tc-edit', title: `Write ${ed[1]}`, kind: 'edit', content: [diff], locations: [{ path: file }] }, options: OPTS })
    log({ permission: 'edit', file, outcome: r.outcome })
    if (r.outcome?.outcome === 'selected' && r.outcome.optionId === 'ao') { fs.writeFileSync(file, ed[2]); log({ wrote: file }); update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-edit', status: 'completed', content: [diff] }) }
    else update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-edit', status: 'failed' })
  } else if (rd) {
    update({ sessionUpdate: 'tool_call', toolCallId: 'tc-read', title: `Read ${rd[1]}`, kind: 'read', status: 'pending', locations: [{ path: rd[1] }] })
    const r = await ask('session/request_permission', { sessionId: 'sess-1', toolCall: { toolCallId: 'tc-read', title: `Read ${rd[1]}`, kind: 'read', locations: [{ path: rd[1] }] }, options: OPTS })
    log({ permission: 'read', path: rd[1], outcome: r.outcome })
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'tc-read', status: r.outcome?.optionId === 'ao' ? 'completed' : 'failed' })
  } else if (/\bHANG\b/.test(text)) {
    update({ sessionUpdate: 'tool_call', toolCallId: 'tc-hang', title: 'Thinking hard', kind: 'think', status: 'in_progress' })
    await new Promise((res) => { t.cancel = res })
    if (process.env.FAKE_ACP_STUBBORN === '1') return await new Promise(() => undefined) // never answers: only a kill ends it
    return end('cancelled')
  }
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } })
  end('end_turn')
}

let buf = ''
process.stdin.on('data', (b) => {
  buf += b
  for (let i; (i = buf.indexOf('\n')) >= 0;) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    if (!line.trim()) continue
    const m = JSON.parse(line)
    if (m.method === 'initialize') { log({ initialize: m.params, ownEnv: { token: !!process.env.BOATHOUSE_MCP_TOKEN } }); send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: process.env.FAKE_ACP_LOAD === '1', promptCapabilities: {}, ...(process.env.FAKE_ACP_NOHTTP === '1' ? {} : { mcpCapabilities: { http: true } }) }, authMethods: process.env.FAKE_ACP_AUTH === '1' ? [{ id: 'login', name: 'Login', description: 'Run `fake login` in Terminal' }] : [], agentInfo: { name: 'fakeacp', version: '0' } } }) }
    else if (m.method === 'session/new') { if (process.env.FAKE_ACP_AUTH === '1') send({ id: m.id, error: { code: -32000, message: 'Authentication required' } }); else if (process.env.FAKE_ACP_REJECTMCP === '1' && m.params.mcpServers?.length) { log({ rejected: true }); send({ id: m.id, error: { code: -32602, message: 'Invalid params: mcpServers' } }) } else { cwd = m.params.cwd; mcp = m.params.mcpServers?.find((x) => x.name === 'boathouse'); log({ new: m.params }); send({ id: m.id, result: { sessionId: 'sess-1', ...(process.env.FAKE_ACP_OPTIONS === '1' ? { configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'small', options: [{ value: 'small', name: 'Small' }, { value: 'big', name: 'Big' }] }, { id: 'approve', name: 'Auto approve', type: 'select', currentValue: 'off', options: [{ value: 'on', name: 'On' }] }] } : {}), modes: { currentModeId: 'default', availableModes: process.env.FAKE_ACP_PROFILE === '1' ? [{ id: 'sup', name: 'Supervised' }, { id: 'auto', name: 'Auto' }, { id: 'full', name: 'Full access' }] : [{ id: 'default', name: 'Default' }, { id: 'ask', name: 'Ask' }] } } }); if (process.env.FAKE_ACP_OPTIONS === '1') update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact', input: { hint: 'focus' } }, { name: '$deploy', description: 'Deploy skill' }, { name: 'bad name', description: 'x' }] }) } }
    else if (m.method === 'session/load') { cwd = m.params.cwd; mcp = m.params.mcpServers?.find((x) => x.name === 'boathouse'); log({ load: m.params }); send({ id: m.id, result: {} }) }
    else if (m.method === 'session/set_config_option') { if (process.env.FAKE_ACP_NOOPTION === '1') send({ id: m.id, error: { code: -32602, message: 'unknown option' } }); else { log({ setOption: m.params.configId, value: m.params.value }); send({ id: m.id, result: {} }) } }
    else if (m.method === 'session/set_mode') { log({ setMode: m.params.modeId }); send({ id: m.id, result: {} }) }
    else if (m.method === 'session/prompt') { const text = m.params.prompt.map((p) => p.text ?? '').join(''); void prompt(m.id, text) }
    else if (m.method === 'session/cancel') { log({ cancel: true }); if (turn) { turn.cancelled = true; turn.cancel?.(); if (turn.child && process.env.FAKE_ACP_STUBBORN !== '1') try { process.kill(-turn.child.pid, 'SIGTERM') } catch {} } }
    else if (m.method === undefined && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); w(m.result ?? { error: m.error }) }
    else if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `fakeacp: ${m.method}` } })
  }
})
process.stdin.on('end', () => process.exit(0))
