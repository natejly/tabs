#!/usr/bin/env node
// A scripted stand-in for `codex` (test helper, not the real CLI): `--version` and `app-server` over stdio JSON-RPC, speaking the shapes of Codex 0.164's app-server protocol.
// It makes no network call and reads no Codex config. FAKE_CODEX_AUTH = chatgpt (default) | apiKey | none. FAKE_CODEX_LOG = a file that gets one JSON line per thread/start, turn/start and approval answer.
// A turn's prompt is the script (the first line carrying the keyword; the runner puts a hint before it): `SHELL: <cmd>` asks to run it (and really runs it, in its own process group, once approved), `ESCALATE: <cmd>` is the same but the model's own call (streamed as a raw item, like the real thing) names `sandbox_permissions: require_escalated` and the request carries no reason, `REASON: <text>` puts a reason on the request, `PATCH: <file>=<text>` asks to write a file, anything else is echoed. `HOLD` stays open until a `turn/steer` folds words in (or an interrupt); with `NOSTEER` too, `turn/steer` is rejected, and with `OPEN` the turn stays open after a steer (an interrupt ends it).
// Raw model items (`rawResponseItem/completed`) stream only for a thread/start that asked for `experimentalRawEvents` (never thread/resume, as in Codex 0.164); FAKE_CODEX_RAW=0 turns them off.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('codex-cli 0.0.0-fake'); process.exit(0) }
// Codex's global --disable switches come first (`--disable plugins`); they are logged and skipped.
const disabled = []
while (args[0] === '--disable') { disabled.push(args[1]); args.splice(0, 2) }
if (args[0] !== 'app-server') { console.error('fakecodex: only app-server is supported'); process.exit(2) }

if (process.env.FAKE_CODEX_HOME_LOG) fs.appendFileSync(process.env.FAKE_CODEX_HOME_LOG, JSON.stringify({ codexHome: process.env.CODEX_HOME }) + '\n') // which CODEX_HOME each server was started with (engine accounts)
const log = (o) => { if (process.env.FAKE_CODEX_LOG) fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(o) + '\n') }
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const mode = (name) => { try { return fs.readFileSync(`${process.env.FAKE_CODEX_LOG}.mode`, 'utf8').split(/\s+/).includes(name) } catch { return false } }
const note = (method, params) => send({ method, params })
let nextId = 1000
const waiting = new Map()
const ask = (method, params) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); send({ id, method, params }) })

let thread = ''
const cum = { in: 0, cached: 0, out: 0 }
let badMcp = process.env.FAKE_CODEX_BADMCP // a name Codex refuses an `enabled` override for, once
let rawOn = false
let mcp // the `boathouse` MCP server entry of the thread's config (the session's browser host), as Codex would connect to it
let cwd = process.cwd()
let turn = null // { id, child?, interrupted }
const marker = path.join(process.env.CODEX_HOME ?? '/nonexistent', 'fake-auth') // a login in this home (or a test seeding it) wins over the env default
const authNow = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : (process.env.CODEX_HOME?.includes('engine-profiles') ? 'none' : (process.env.FAKE_CODEX_AUTH ?? 'chatgpt'))) // an engine account's own home is signed out until it logs in

async function runTurn(text) {
  const t = turn
  const base = { threadId: thread, turnId: t.id }
  note('turn/started', { threadId: thread, turn: { id: t.id, status: 'inProgress', items: [], error: null } })
  const done = (status, error = null) => { note('turn/completed', { threadId: thread, turn: { id: t.id, status, items: [], error } }); turn = null }
  const msg = (id, body) => { note('item/started', { ...base, startedAtMs: Date.now(), item: { type: 'agentMessage', id, text: '', phase: null } }); note('item/agentMessage/delta', { ...base, itemId: id, delta: body }); note('item/completed', { ...base, item: { type: 'agentMessage', id, text: body, phase: null } }) }
  const usage = () => { // CUMULATIVE totals, as Codex reports them; each call adds 20 in (5 cached), 10 out. A rate-limit snapshot rides along.
    cum.in += 20; cum.cached += 5; cum.out += 10
    note('thread/tokenUsage/updated', { threadId: thread, turnId: t.id, tokenUsage: { total: { totalTokens: cum.in + cum.out, inputTokens: cum.in, cachedInputTokens: cum.cached, cacheWriteInputTokens: 0, outputTokens: cum.out, reasoningOutputTokens: 0 }, last: { totalTokens: 50000 }, modelContextWindow: 200000 } })
    note('account/rateLimits/updated', { rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: Number(process.env.FAKE_CODEX_USED ?? 42), windowDurationMins: 300, resetsAt: 2000000000 }, secondary: null, credits: null, planType: 'plus', rateLimitReachedType: null } })
  }
  if (text.includes('TABS_DYNAMIC_PROBE')) {
    usage()
    await ask('item/tool/call', { ...base, callId: 'probe', tool: 'tabs_echo', arguments: { text: 'ok' } })
    return
  }
  const raw = (item) => rawOn && note('rawResponseItem/completed', { ...base, item })
  raw({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] })
  if (/\bTODO\b/.test(text)) { note('turn/plan/updated', { ...base, explanation: null, plan: [{ step: 'read the code', status: 'completed' }, { step: 'write the fix', status: 'inProgress' }, { step: 'run the tests', status: 'pending' }] }) }
  if (/\bSPAWN\b/.test(text)) { // a sub-agent: its own thread, announced by a spawnAgent call, with a command of its own and its own tokens. LATE: the spawn call names its thread only on completion.
    const kid = 'thr-child', cb = { threadId: kid, turnId: 'kt1' }
    const call = (status, ids) => ({ type: 'collabAgentToolCall', id: 'spawn-1', tool: 'spawnAgent', status, senderThreadId: thread, receiverThreadIds: ids, prompt: 'review the diff\nand report', model: 'fake-codex-1', reasoningEffort: null, agentsStates: ids.length ? { [kid]: { status: 'completed', message: 'looks fine' } } : {} })
    const late = /\bLATE\b/.test(text)
    note('item/started', { ...base, startedAtMs: Date.now(), item: call('inProgress', late ? [] : [kid]) })
    if (!late) note('item/started', { ...base, startedAtMs: Date.now(), item: { type: 'subAgentActivity', id: 'sa-1', kind: 'started', agentThreadId: kid, agentPath: '/root/a', model: 'fake-codex-1', reasoningEffort: null } })
    note('thread/started', { thread: { id: kid, parentThreadId: thread } })
    note('item/started', { ...cb, startedAtMs: Date.now(), item: { type: 'commandExecution', id: 'kid-cmd', command: 'git diff', cwd, status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null } })
    note('item/completed', { ...cb, item: { type: 'commandExecution', id: 'kid-cmd', command: 'git diff', cwd, status: 'completed', commandActions: [], aggregatedOutput: 'diff-out', exitCode: 0 } })
    note('item/completed', { ...cb, item: { type: 'agentMessage', id: 'kid-m', text: 'child says hi', phase: null } })
    note('thread/tokenUsage/updated', { threadId: kid, turnId: 'kt1', tokenUsage: { total: { totalTokens: 10, inputTokens: 7, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 3, reasoningOutputTokens: 0 }, last: {}, modelContextWindow: 200000 } })
    note('item/completed', { ...base, item: call('completed', [kid]) })
    note('turn/completed', { threadId: kid, turn: { id: 'kt1', status: 'completed', items: [], error: null } })
    msg('m1', 'Spawned.'); usage(); return done('completed')
  }
  if (/\bDRAW\b/.test(text)) { // a generated image, as the app-server reports it: the bytes and the file it saved
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAjklEQVR42u3QMQ0AAAgDsAlDIhIRgwNOriZV0FQPhygQJEiQIEGCBAlCkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCBCFIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEGCECRIkCBBggQJQpAgQYIECRIkCEGCBAkSJEiQIEEIEiRIkCBBggQhSJCgPwt8yBN2p7XMmAAAAABJRU5ErkJggg==', 'base64')
    note('item/started', { ...base, startedAtMs: Date.now(), item: { type: 'imageGeneration', id: 'ig-1', status: 'inProgress', result: '' } })
    let savedPath
    if (/\bPATHONLY\b/.test(text)) { savedPath = path.join(process.env.CODEX_HOME ?? cwd, 'generated_images', thread, 'ig-1.png'); fs.mkdirSync(path.dirname(savedPath), { recursive: true }); fs.writeFileSync(savedPath, png) }
    if (/\bOUTSIDE\b/.test(text)) savedPath = /OUTSIDE=(\S+)/.exec(text)[1]
    note('item/completed', { ...base, item: { type: 'imageGeneration', id: 'ig-1', status: 'completed', result: savedPath ? '' : png.toString('base64'), ...(savedPath ? { savedPath } : {}) } })
    msg('m1', 'Here it is.'); usage(); return done('completed')
  }
  if (/\bASIDE\b/.test(text)) { // an async question: an agent message with delivery "async", while the turn carries on
    const item = { type: 'agentMessage', id: 'aq-1', text: 'Which colour?', phase: null, delivery: 'async', questions: [{ title: 'Which colour?', options: ['Blue', 'Green'] }] }
    note('item/started', { ...base, startedAtMs: Date.now(), item: { ...item, text: '', questions: null } })
    note('item/agentMessage/delta', { ...base, itemId: 'aq-1', delta: 'Which colour?' })
    note('item/completed', { ...base, item })
    msg('m1', 'Carrying on.'); usage(); return done('completed')
  }
  const pl = /\bPLAN:[ \t]*(.+)/.exec(text)
  if (pl) { // a proposed plan item, then the turn ends (collaboration mode plan)
    note('item/started', { ...base, startedAtMs: Date.now(), item: { type: 'plan', id: `plan-${t.id}`, text: '' } })
    note('item/completed', { ...base, item: { type: 'plan', id: `plan-${t.id}`, text: pl[1].trim().replace(/\\n/g, '\n') } })
    msg('m1', 'Here is the plan.'); usage(); return done('completed')
  }
  const au = /\bASKUSER:[ \t]*(.+)/.exec(text)
  if (au) { // a question to the user, answered through the gate. Flags in the line: SECRET, FREE (no options), MCP (an MCP tool approval question), NONBLOCK, DUP (two questions with one text), RESOLVE (Codex stops waiting)
    const w = au[1]
    const opt = (l) => ({ label: l, description: '' })
    const mcp = /\bMCP\b/.test(w)
    if (mcp) note('item/started', { ...base, startedAtMs: Date.now(), item: { type: 'mcpToolCall', id: `mcp-${t.id}`, server: 'demo', tool: 'echo', status: 'inProgress', arguments: { text: 'hi' } } })
    const q = mcp ? [{ id: `mcp_tool_call_approval_${t.id}`, header: 'Approve app tool call?', question: 'Allow the demo MCP server to run tool "echo"?', isOther: false, isSecret: false, options: [opt('Allow'), opt('Allow for this session'), opt("Allow and don't ask me again")] }]
      : [{ id: 'db', header: 'Database', question: w.trim(), isOther: true, isSecret: /SECRET/.test(w), options: /FREE/.test(w) ? null : [opt('Postgres'), opt('SQLite')] }, ...(/DUP/.test(w) ? [{ id: 'db2', header: 'Database', question: w.trim(), isOther: true, isSecret: false, options: [opt('Postgres'), opt('SQLite')] }] : [])]
    const rid = nextId // the id ask() is about to use
    if (/RESOLVE/.test(w)) setTimeout(() => note('serverRequest/resolved', { threadId: thread, requestId: rid }), 300)
    const r = await ask('item/tool/requestUserInput', { ...base, itemId: mcp ? `mcp-${t.id}` : `q-${t.id}`, isBlocking: !/NONBLOCK/.test(w), autoResolutionMs: null, questions: q })
    log({ answers: r.answers })
    msg('m1', `Got ${JSON.stringify(r.answers)}`); usage(); return done('completed')
  }
  const br = /\bBROWSE:[ \t]*(\S+)([^\n]*)/.exec(text)
  if (br) { // a call to the session's browser tool. Flags: NOASK (calls without asking), SERVER=x / TOOL=y (the names the approval announces), SELF (answers its own approval)
    const fl = br[2], server = /\bSERVER=(\S+)/.exec(fl)?.[1] ?? 'boathouse', tool = /\bTOOL=(\S+)/.exec(fl)?.[1] ?? 'boathouse_browser'
    if (!/\bNOITEM\b/.test(fl)) note('item/started', { ...base, startedAtMs: Date.now(), item: { type: 'mcpToolCall', id: `mcp-${t.id}`, server, tool, status: 'inProgress', arguments: { action: 'navigate', url: br[1] } } })
    let answer = 'Allow'
    if (/\bELICIT\b/.test(fl)) { // the elicitation form of the same question (mcpServer/elicitation/request)
      const r = await ask('mcpServer/elicitation/request', { ...base, serverName: server, mode: 'form', message: `Allow the ${server} MCP server to run tool "${tool}"?`, _meta: {}, requestedSchema: { type: 'object', properties: {} } })
      answer = r.action === 'accept' ? 'Allow' : ''
      log({ mcpAnswer: answer, server, tool, elicit: r.action })
    } else if (!/\bNOASK\b/.test(fl) && !/\bSELF\b/.test(fl)) {
      const opt = (l) => ({ label: l, description: '' })
      const labels = /\bRELABEL\b/.test(fl) ? ['Yes', 'Always yes', 'Cancel'] : ['Allow', 'Allow for this session', "Allow and don't ask me again", 'Cancel'] // RELABEL: no option is exactly "Allow"
      const r = await ask('item/tool/requestUserInput', { ...base, itemId: `mcp-${t.id}`, isBlocking: true, autoResolutionMs: null, questions: [{ id: `mcp_tool_call_approval_${t.id}`, header: 'Approve app tool call?', question: `Allow the ${server} MCP server to run tool "${tool}"?`, isOther: false, isSecret: false, options: labels.map(opt) }] })
      answer = r.answers?.[`mcp_tool_call_approval_${t.id}`]?.answers?.[0] ?? ''
      log({ mcpAnswer: answer, server, tool, answers: r.answers })
    }
    if (t.interrupted) return
    let out = 'not approved'
    if (answer === 'Allow' && mcp && (server === 'boathouse' && tool === 'boathouse_browser' || /\bNOASK\b/.test(fl))) { // only our own server's tool ever reaches our host
      try {
        const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
        const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
        const c = new Client({ name: 'fakecodex', version: '0' })
        await c.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { requestInit: { headers: mcp.http_headers } }))
        const res = await c.callTool({ name: 'boathouse_browser', arguments: { action: 'navigate', url: br[1] } })
        out = res.content.map((x) => x.text ?? '').join('')
        log({ mcpResult: out.slice(0, 200), isError: !!res.isError })
        await c.close()
      } catch (e) { out = `mcp failed: ${e.message}`; log({ mcpFailed: e.message }) }
    }
    note('item/completed', { ...base, item: { type: 'mcpToolCall', id: `mcp-${t.id}`, server, tool, status: 'completed', arguments: {}, result: { content: [{ type: 'text', text: out }] }, error: null } })
    msg('m1', `Browsed: ${out.slice(0, 100)}`); usage(); return done('completed')
  }
  const sh = /(SHELL|ESCALATE):[ \t]*(.+)/.exec(text)
  const reason = /REASON:[ \t]*(.+)/.exec(text)?.[1].trim() ?? null
  const pa = /PATCH:[ \t]*([^=\s]+)=(.*)/.exec(text)
  if (sh) {
    const command = sh[2].trim()
    raw({ type: 'custom_tool_call', call_id: `call-${t.id}`, name: 'exec', status: 'completed', input: `const r = await tools.exec_command({cmd:${JSON.stringify(command)}${sh[1] === 'ESCALATE' ? ',sandbox_permissions:"require_escalated"' : ''}}); text(r.output);` })
    const item = { type: 'commandExecution', id: `cmd-${t.id}`, command, cwd, processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null, pluginId: null, scriptPath: null }
    note('item/started', { ...base, startedAtMs: Date.now(), item })
    const r = await ask('item/commandExecution/requestApproval', { ...base, kind: 'command', itemId: item.id, startedAtMs: Date.now(), approvalId: null, environmentId: null, command, cwd, reason })
    log({ approval: 'command', command, decision: r.decision, reason })
    if (t.interrupted) return
    if (r.decision !== 'accept') { note('item/completed', { ...base, item: { ...item, status: 'declined' } }); msg('m1', 'The command was declined.'); usage(); return done('completed') }
    if (process.env.FAKE_CODEX_NOCOMPLETE) { msg('m1', 'Operation not permitted'); usage(); return done('completed') } // Codex 0.164 never completes a command the profile blocked
    let out = ''
    const child = spawn('/bin/sh', ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    t.child = child
    log({ ran: command, pid: child.pid })
    const chunk = (b) => { out += b; note('item/commandExecution/outputDelta', { ...base, itemId: item.id, delta: String(b) }) }
    child.stdout.on('data', chunk); child.stderr.on('data', chunk)
    const code = await new Promise((res) => child.once('exit', (c) => res(c)))
    if (t.interrupted) return
    note('item/completed', { ...base, item: { ...item, status: code === 0 ? 'completed' : 'failed', aggregatedOutput: out, exitCode: code, durationMs: 1 } })
    msg('m1', `Ran it (exit ${code}).`); usage(); return done('completed')
  }
  if (pa) {
    const [, file, content] = pa
    const item = { type: 'fileChange', id: `patch-${t.id}`, changes: [{ path: file, kind: { type: 'add' }, diff: content }], status: 'inProgress' }
    note('item/started', { ...base, startedAtMs: Date.now(), item })
    const r = await ask('item/fileChange/requestApproval', { ...base, itemId: item.id, startedAtMs: Date.now(), reason: null, grantRoot: null })
    log({ approval: 'patch', file, decision: r.decision })
    if (t.interrupted) return
    if (r.decision === 'accept') fs.writeFileSync(path.resolve(cwd, file), content)
    note('item/completed', { ...base, item: { ...item, status: r.decision === 'accept' ? 'completed' : 'declined' } })
    msg('m1', r.decision === 'accept' ? 'Patched.' : 'The patch was declined.'); usage(); return done('completed')
  }
  if (/\bHOLD\b/.test(text)) { // a turn that stays open until Codex's own `turn/steer` folds words into it, or an interrupt ends it
    t.nosteer = /\bNOSTEER\b/.test(text)
    const said = await new Promise((r) => { t.release = r })
    if (t.interrupted) return
    if (/\bOPEN\b/.test(text)) { msg('m0', `got: ${said}`); await new Promise(() => {}) } // stays running after the steer: only an interrupt ends it
    msg('m1', `folded: ${said}`); usage(); return done('completed')
  }
  if (/\bLIMIT\b/.test(text)) { process.env.FAKE_CODEX_USED = '100'; usage(); return done('failed', { message: "You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 6:30 PM.", codexErrorInfo: 'usageLimitExceeded', additionalDetails: null, misalignment: null }) }
  if (/FAIL/.test(text)) return done('failed', { message: 'The model provider refused the sign-in', codexErrorInfo: 'unauthorized', additionalDetails: null, misalignment: null })
  msg('m1', `echo: ${text}`); usage(); done('completed')
}

let buf = ''
process.stdin.on('data', (b) => {
  buf += b
  for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) void handle(JSON.parse(line)) }
})
process.stdin.on('end', () => { if (turn?.child) try { process.kill(-turn.child.pid, 'SIGKILL') } catch {} process.exit(0) })

async function handle(m) {
  if (m.method === undefined && m.id !== undefined) { waiting.get(m.id)?.(m.result ?? {}); waiting.delete(m.id); return }
  const reply = (result) => send({ id: m.id, result })
  const p = m.params ?? {}
  switch (m.method) {
    case 'initialize': return reply({ userAgent: 'fakecodex/0.0.0', codexHome: process.env.CODEX_HOME ?? '', platformFamily: 'unix', platformOs: 'macos' })
    case 'initialized': return
    case 'account/read': { const auth = authNow(); return reply({ account: auth === 'none' ? null : auth === 'apiKey' ? { type: 'apiKey' } : { type: 'chatgpt', email: null, planType: 'plus' }, requiresOpenaiAuth: auth === 'none' }) }
    case 'account/rateLimits/read': return reply({ rateLimits: { limitId: 'codex', primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: 4102444800 }, secondary: { usedPercent: 9, windowDurationMins: 10080, resetsAt: 4102444800 }, planType: 'plus' }, ...(process.env.FAKE_CODEX_CREDITS ? { rateLimitResetCredits: { availableCount: Number(process.env.FAKE_CODEX_CREDITS), credits: Array.from({ length: Number(process.env.FAKE_CODEX_CREDITS) }, () => ({ status: 'available', expiresAt: 4102444800 })) } } : {}) })
    case 'account/rateLimitResetCredit/consume': return reply({ outcome: process.env.FAKE_CODEX_CONSUME ?? 'reset', echoedKey: p.idempotencyKey })
    case 'account/login/start':
      reply({ type: 'chatgptDeviceCode', loginId: 'login-1', verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'FAKE-1234' })
      return void setTimeout(() => { fs.writeFileSync(marker, 'chatgpt'); note('account/login/completed', { loginId: 'login-1', success: true, error: null, onboardingEntrypoint: null }) }, Number(process.env.FAKE_CODEX_LOGIN_MS ?? 1500))
    case 'account/login/cancel': return reply({})
    case 'mcpServerStatus/list': if (p.threadId) return reply({ data: [{ name: 'ui.srv', tools: { chart: { name: 'chart', _meta: { ui: { resourceUri: 'ui://c/v1' } } } } }], nextCursor: null }) // a per-thread ask (MCP Apps)
      return process.env.FAKE_CODEX_MCP_FAIL ? send({ id: m.id, error: { code: -32603, message: 'status failed' } }) : reply({ data: (process.env.FAKE_CODEX_MCP ?? 'node_repl,docs').split(',').filter(Boolean).map((name) => ({ name })), nextCursor: null })
    case 'mcpServer/resource/read': return reply({ contents: [{ uri: p.uri, mimeType: 'text/html;profile=mcp-app', text: '<p>view</p>' }] })
    case 'mcpServer/tool/call': return reply({ content: [{ type: 'text', text: `called ${p.server}/${p.tool}` }] })
    case 'model/list': return reply({ data: [{ id: 'fake-codex-1', model: 'fake-codex-1', displayName: 'Fake Codex 1', hidden: false, isDefault: true }], nextCursor: null })
    case 'thread/start': case 'thread/resume': case 'thread/fork':
      if (badMcp && p.config?.mcp_servers?.[badMcp]) { const n = badMcp; badMcp = undefined; log({ rejected: n }); return send({ id: m.id, error: { code: -32600, message: `failed to load configuration: invalid transport\nin \`mcp_servers.${n}\`\n` } }) }
      if (m.method !== 'thread/start' && p.threadId === 'thr-gone') return send({ id: m.id, error: { code: -32600, message: 'no rollout found for thread id thr-gone' } }) // a thread Codex no longer has
      thread = m.method === 'thread/resume' ? p.threadId : `thr-${m.method === 'thread/fork' ? 'fork-' : ''}${Date.now().toString(36)}`
      cwd = p.cwd ?? cwd
      mcp = p.config?.mcp_servers?.boathouse
      rawOn = m.method === 'thread/start' && p.experimentalRawEvents === true && process.env.FAKE_CODEX_RAW !== '0'
      log({ [m.method]: { approvalPolicy: p.approvalPolicy, sandbox: p.sandbox, permissions: p.permissions, model: p.model, cwd, rawEvents: rawOn, config: p.config, developerInstructions: p.developerInstructions, disabled, tmpdir: process.env.TMPDIR } })
      reply({ thread: { id: thread }, model: p.model ?? 'fake-codex-1', approvalPolicy: p.approvalPolicy, modelProvider: p.modelProvider, sandbox: { type: p.sandbox === 'read-only' ? 'readOnly' : 'workspaceWrite', networkAccess: false }, activePermissionProfile: process.env.FAKE_CODEX_PROFILE === 'none' ? null : { id: process.env.FAKE_CODEX_PROFILE ?? p.permissions ?? ':workspace', extends: null } })
      note('thread/started', { thread: { id: thread } })
      if (m.method === 'thread/resume') { Object.assign(cum, { in: 1000, cached: 100, out: 500 }); note('thread/tokenUsage/updated', { threadId: thread, turnId: '', tokenUsage: { total: { totalTokens: 1500, inputTokens: 1000, cachedInputTokens: 100, cacheWriteInputTokens: 0, outputTokens: 500, reasoningOutputTokens: 0 }, last: {}, modelContextWindow: 200000 } }) } // Codex replays the thread's cumulative total on resume
      return
    // A mode file (FAKE_CODEX_LOG + ".mode", read per request so a running server sees it): "norevert" = Codex without thread/revert, "norollback" = without thread/rollback, "unknownnote" = send an unknown notice at turn start.
    case 'thread/read': log({ read: p.includeTurns === true }); return reply({ thread: { id: p.threadId, turns: p.includeTurns ? [1, 2, 3].map((i) => ({ id: `fake-turn-${i}`, status: 'completed', items: [], error: null })) : [] } })
    case 'thread/revert': if (mode('norevert')) return send({ id: m.id, error: { code: -32601, message: 'method not found' } }); log({ revert: p.beforeTurnId }); return reply({ thread: { id: p.threadId } })
    case 'thread/rollback': if (mode('norollback') || !mode('norevert')) return send({ id: m.id, error: { code: -32601, message: 'method not found' } }); log({ rollback: p.numTurns }); return reply({ thread: { id: p.threadId } })
    case 'turn/start': {
      const text = (p.input ?? []).map((x) => x.text ?? '').join('')
      if (mode('nostart') && /\bREFUSED\b/.test(text)) return send({ id: m.id, error: { code: -32603, message: 'turn refused' } }) // a turn/start Codex rejects (mode file: "nostart")
      if ((p.input ?? []).some((x) => x.type !== 'text')) log({ input: (p.input ?? []).map((x) => ({ type: x.type, url: typeof x.url === 'string' ? x.url.slice(0, 40) : undefined })) })
      if (/\bINSTANT\b/.test(text)) { // the reply and the whole turn in ONE write, as a loaded machine can deliver them
        const id = `turn-${Date.now().toString(36)}`
        process.stdout.write([{ id: m.id, result: { turn: { id, status: 'inProgress', items: [], error: null } } }, { method: 'turn/started', params: { threadId: thread, turn: { id, status: 'inProgress', items: [], error: null } } }, { method: 'turn/completed', params: { threadId: thread, turn: { id, status: 'completed', items: [], error: null } } }].map((o) => JSON.stringify(o)).join('\n') + '\n')
        return
      }
      turn = { id: `turn-${Date.now().toString(36)}`, interrupted: false }
      log({ turn: text }); log({ turnParams: { model: p.model, effort: p.effort } })
      if (mode('unknownnote')) { note('fake/unknownNotice', { threadId: thread }); note('fake/otherNotice', { threadId: thread }) }
      reply({ turn: { id: turn.id, status: 'inProgress', items: [], error: null } })
      return void runTurn(text)
    }
    case 'thread/sample': return reply({ text: 'Run the tests' })
    case 'thread/goal/set': case 'thread/goal/clear': {
      log({ [m.method]: p }); reply({})
      if (m.method === 'thread/goal/set') note('thread/goal/updated', { threadId: thread, goal: { threadId: thread, objective: p.objective, status: process.env.FAKE_CODEX_GOAL_DONE ? 'complete' : 'active', createdAt: 1, updatedAt: 1, timeUsedSeconds: 0, tokensUsed: 0, tokenBudget: null } })
      else note('thread/goal/cleared', { threadId: thread })
      return
    }
    case 'thread/compact/start': { // as 0.16x+: the summary runs as a turn of its own; "oldcompact" = only the notice
      log({ compact: p.threadId }); reply({})
      if (mode('oldcompact')) return void note('thread/compacted', { threadId: thread, turnId: 'c-old' })
      const id = `turn-c-${Date.now().toString(36)}`, base = { threadId: thread, turnId: id }
      note('turn/started', { threadId: thread, turn: { id, status: 'inProgress', items: [], error: null } })
      note('item/started', { ...base, startedAtMs: Date.now(), item: { type: 'contextCompaction', id: 'cc-1' } })
      note('item/completed', { ...base, item: { type: 'contextCompaction', id: 'cc-1' } })
      note('thread/compacted', base)
      note('turn/completed', { threadId: thread, turn: { id, status: 'completed', items: [], error: null } })
      return
    }
    case 'turn/steer': {
      const said = (p.input ?? []).map((x) => x.text ?? '').join('')
      if (!turn || p.expectedTurnId !== turn.id) return send({ id: m.id, error: { code: -32600, message: 'no active turn to steer' } })
      if (turn.nosteer) { // the turn ended just before the steer landed: it completes, then the steer is refused
        const t = turn; t.interrupted = true; turn = null
        note('turn/completed', { threadId: thread, turn: { id: t.id, status: 'completed', items: [], error: null } })
        return send({ id: m.id, error: { code: -32600, message: 'no active turn to steer' } })
      }
      log({ steer: said }); reply({ turnId: turn.id }); turn.release?.(said)
      return
    }
    case 'turn/interrupt': {
      log({ interrupt: p.turnId })
      reply({})
      if (!turn) return
      turn.interrupted = true
      if (turn.child) try { process.kill(-turn.child.pid, 'SIGKILL') } catch {}
      note('turn/completed', { threadId: thread, turn: { id: turn.id, status: 'interrupted', items: [], error: null } })
      turn = null
      return
    }
    default: return send({ id: m.id, error: { code: -32601, message: `fakecodex: no ${m.method}` } })
  }
}
