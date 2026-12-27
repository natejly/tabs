import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

/**
 * The SDK stand-in when BOATHOUSE_FAKE_PROVIDER=1 (e2e runs): says hello, then stays open until stopped. Never spawns Claude.
 * Every later message pushed into the session (an owner send or steer) is echoed as "Fake session got: <text>" and is one turn that ends with a result (the brief's turn stays open,
 * so a session a Bot started keeps running; a steer first aborts it with a result of its own, as the CLI does). One that says "needs approval" also asks the session's real `canUseTool` for a Write outside the worktree (the policy always asks),
 * so the approval card and its answer take the production path, and its turn ends when that is answered.
 */
export function fakeQuery({ prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options?: Options }): Query {
  const base = { uuid: '00000000-0000-0000-0000-000000000000', session_id: 'fake-sdk' }
  const say = (text: string) => ({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason: null, usage: {} } }) as unknown as SDKMessage
  const done = () => ({ ...base, type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] }) as unknown as SDKMessage // a turn ends
  const queue: SDKMessage[] = [
    { ...base, type: 'system', subtype: 'init', model: 'claude-sonnet-4-5', cwd: '/', tools: [], mcp_servers: [], apiKeySource: 'none', claude_code_version: '0', permissionMode: 'default', slash_commands: [], output_style: 'default', skills: [], plugins: [] } as unknown as SDKMessage,
    say(`Fake session: nothing ran.${options?.env?.CLAUDE_CONFIG_DIR ? ` Config dir: ${options.env.CLAUDE_CONFIG_DIR}` : ''}`), // e2e reads the account folder the session was given
  ]
  let wake = (): void => {}
  const push = (m: SDKMessage) => {
    queue.push(m)
    if (options?.promptSuggestions && m.type === 'result') queue.push({ ...base, type: 'prompt_suggestion', suggestion: 'Run the tests' } as unknown as SDKMessage) // after a turn, as Claude Code does when asked
    wake()
  }
  const tasks = new Map<string, string>() // background work of the scripts below: task id -> the call that started it
  /** One background task the way the CLI reports it: the call, its "running in the background" result, task_started. */
  const launch = (id: string, call: { id: string; name: string; input: Record<string, unknown> }, task: Record<string, unknown>) => {
    tasks.set(id, call.id)
    push({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: `m-${call.id}`, type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', ...call }], stop_reason: null, usage: {} } } as unknown as SDKMessage)
    push({ ...base, type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: `Running in the background with ID: ${id}` }] } } as unknown as SDKMessage)
    push({ ...base, type: 'system', subtype: 'task_started', task_id: id, tool_use_id: call.id, is_backgrounded: true, ...task } as unknown as SDKMessage)
  }
  const ended = (id: string, status: string) => push({ ...base, type: 'system', subtype: 'task_notification', task_id: id, ...(tasks.get(id) ? { tool_use_id: tasks.get(id) } : {}), status, summary: `Fake task ${status}`, output_file: '/x' } as unknown as SDKMessage)
  /** Like the CLI: the call returns at once and the task's own notification follows. "stuck" ones refuse; "slow" ones take the call and go on. */
  const stopTask = async (id: string): Promise<void> => {
    if (/stuck/.test(id)) throw new Error('The command did not stop')
    if (!/slow/.test(id)) setTimeout(() => ended(id, 'stopped'), 400)
  }
  const closed = new Promise<void>((r) => options?.abortController?.signal.addEventListener('abort', () => r()))
  let close = (): void => {}
  const stopped = new Promise<void>((r) => (close = r))
  void (async () => {
    let first = true, fgOpen = false // fgOpen: foreground agents are running, so the CLI takes no new message until a steer cuts in
    for await (const m of prompt) {
      if (first) { first = false; continue } // the brief
      const c = (m.message as { content?: unknown }).content
      const t = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b as { text?: string }).text ?? '').join('') : ''
      if (fgOpen && m.priority !== 'now') continue // held behind the foreground agents, as the CLI does: no echo, no answer
      if (m.priority === 'now') fgOpen = false
      if (m.priority === 'now' && !/^fgagents \d+$/i.test(t.trim())) push(done()) // the foreground-agents script keeps the turn it starts open
      if (m.uuid) push({ ...base, type: 'user', message: m.message, parent_tool_use_id: null, isReplay: true, uuid: m.uuid } as unknown as SDKMessage) // --replay-user-messages: the CLI echoes each message it takes into a turn (the tab's queued bubble clears on it) // a steer: like the CLI, the turn in flight is aborted with a result of its own, then the steer is answered
      const sent = Array.isArray(c) ? c.map((b) => (b as { type?: string }).type).filter((k) => k && k !== 'text') : [] // pictures and PDFs that came with the words (attachmap.ts)
      const cmd = m.priority !== 'now' && !sent.length ? /^\/(compact|context|cost)(\s|$)/.exec(t) : null // a slash command that is the whole message runs as a command (never answered as chat); text merely starting with a slash is chat
      push(say(cmd ? `Fake command ran: /${cmd[1]}` : `Fake session got: ${t.replace(/</g, '\u2039')}${sent.length ? ` [attached: ${sent.join(', ')}]` : ''}`))
      const g = /^\/goal (.+)$/s.exec(t.trim()) // Claude Code's own /goal reports the goal it keeps with an active_goal message
      if (g) push({ ...base, type: 'active_goal', value: /^clear$/i.test(g[1]!) ? null : { condition: g[1]!, iterations: 0, set_at: Date.now(), tokens_at_start: 0 } } as unknown as SDKMessage)
      const web = /^browse (\S+)/i.exec(t.trim()) // e2e: "browse <url>" drives the session's Tabs browser server like the engine would (permission check, then navigate and read_page over MCP)
      const pv = /^preview (\d+)/i.exec(t.trim()) // e2e: "preview <port>" opens that dev server in the session's own preview tab and clicks its first control over MCP
      const srv = (options?.mcpServers as Record<string, { url: string; headers: Record<string, string> }> | undefined)?.boathouse
      if ((web || pv) && srv && options?.canUseTool) {
        const ok = await options.canUseTool('mcp__boathouse__boathouse_browser', pv ? { action: 'preview_open', port: +pv[1]! } : { action: 'navigate', url: web![1] }, { signal: options.abortController!.signal, toolUseID: 'fake-browse' } as never)
        const c = new Client({ name: 'fake-claude', version: '1' })
        try {
          await c.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: Object.fromEntries(Object.entries(srv.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => String(options.env?.[n] ?? ''))])) } })) // the header names a variable of the session's env, as Claude Code expands it
          const call = async (args: Record<string, unknown>): Promise<string> => ((await c.callTool({ name: 'boathouse_browser', arguments: args })) as { content: { text?: string }[] }).content.map((x) => x.text ?? '').join('\n')
          if (pv) {
            const open = ok?.behavior === 'allow' ? await call({ action: 'preview_open', port: +pv[1]! }) : 'not allowed'
            push(say(`Fake preview: ${open.split('\n')[0]!.slice(0, 120)}`))
            const snap = /snapshotId: (\S+)/.exec(await call({ action: 'read_page' }))?.[1]
            push(say(`Fake preview click: ${snap ? (await call({ action: 'click', ref: 'e1', snapshotId: snap })).slice(0, 120) : 'no snapshot'}`))
          } else {
          const nav = ok?.behavior === 'allow' ? await call({ action: 'navigate', url: web![1] }) : 'not allowed'
          push(say(`Fake browse: ${nav.split('\n')[0]!.slice(0, 120)}`))
          push(say(`Fake browse read: ${(await call({ action: 'read_page' })).replace(/\n+/g, ' ').slice(0, 160)}`))
          }
        } catch (e) { push(say(`Fake browse failed: ${String(e).slice(0, 160)}`)) } finally { void c.close().catch(() => undefined) }
      }
      const cx = /^ctx (\d+)$/i.exec(t.trim()) // e2e: "ctx <n>" is a reply whose usage puts n tokens in context (as the real engine reports); "compact <n>" is a compaction down to n
      if (cx) push({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: `cx${cx[1]}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: `Fake context: ${cx[1]}` }], stop_reason: null, usage: { input_tokens: 10, cache_read_input_tokens: +cx[1]! - 10, cache_creation_input_tokens: 0, output_tokens: 5 } } } as unknown as SDKMessage)
      const cp = /^compact (\d+)$/i.exec(t.trim())
      if (cp) push({ ...base, type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 300_000, post_tokens: +cp[1]! } } as unknown as SDKMessage)
      const del = /^delegate (.+)/is.exec(t.trim()) // e2e: "delegate <brief>" starts a helper over the session's own MCP server (permission check first, as the engine would)
      if (del && srv && options?.canUseTool) {
        const ok = await options.canUseTool('mcp__boathouse__delegate_task', { task: del[1] }, { signal: options.abortController!.signal, toolUseID: 'fake-delegate' } as never)
        const c = new Client({ name: 'fake-claude', version: '1' })
        try {
          await c.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: Object.fromEntries(Object.entries(srv.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => String(options.env?.[n] ?? ''))])) } }))
          const r = ok?.behavior === 'allow' ? ((await c.callTool({ name: 'delegate_task', arguments: { task: del[1], title: 'Fake helper' } })) as { content: { text?: string }[] }).content.map((x) => x.text ?? '').join('\n') : 'not allowed'
          push(say(`Fake delegate: ${r.split('\n')[0]!.slice(0, 160)}`))
        } catch (e) { push(say(`Fake delegate failed: ${String(e).slice(0, 160)}`)) } finally { void c.close().catch(() => undefined) }
      }
      const shr = /^share (.+)/is.exec(t.trim()) // e2e: "share <path> <path>..." calls the session's send_to_owner tool over MCP (permission check first, as the engine would)
      if (shr && srv && options?.canUseTool) {
        const files = shr[1]!.trim().split(/\s+/)
        const ok = await options.canUseTool('mcp__boathouse__send_to_owner', { files, caption: 'Fake caption' }, { signal: options.abortController!.signal, toolUseID: 'fake-share' } as never)
        const c = new Client({ name: 'fake-claude', version: '1' })
        try {
          await c.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: Object.fromEntries(Object.entries(srv.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => String(options.env?.[n] ?? ''))])) } }))
          const r = ok?.behavior === 'allow' ? ((await c.callTool({ name: 'send_to_owner', arguments: { files, caption: 'Fake caption' } })) as { content: { text?: string }[] }).content.map((x) => x.text ?? '').join(' | ') : 'not allowed'
          push(say(`Fake share: ${r.slice(0, 900)}`))
        } catch (e) { push(say(`Fake share failed: ${String(e).slice(0, 160)}`)) } finally { void c.close().catch(() => undefined) }
      }
      const rd = /^render (.+)/is.exec(t.trim()) // e2e: "render <file>..." calls the session's html_render tool over MCP with each file's text (permission check first, as the engine would)
      if (rd && srv && options?.canUseTool) {
        const c = new Client({ name: 'fake-claude', version: '1' })
        try {
          await c.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: Object.fromEntries(Object.entries(srv.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => String(options.env?.[n] ?? ''))])) } }))
          for (const f of rd[1]!.trim().split(/\s+/)) {
            const args = { title: basename(f, '.html'), html: readFileSync(resolve(options.cwd ?? '.', f), 'utf8') }
            const ok = await options.canUseTool('mcp__boathouse__html_render', args, { signal: options.abortController!.signal, toolUseID: `fake-render-${f}` } as never)
            const r = ok?.behavior === 'allow' ? ((await c.callTool({ name: 'html_render', arguments: args })) as { content: { text?: string }[] }).content.map((x) => x.text ?? '').join(' | ') : 'not allowed'
            push(say(`Fake render: ${r.slice(0, 200)}`))
          }
        } catch (e) { push(say(`Fake render failed: ${String(e).slice(0, 160)}`)) } finally { void c.close().catch(() => undefined) }
      }
      const tl = /^tool (\S+) (\{.*\})$/is.exec(t.trim()) // e2e: "tool <name> <json>" calls one of the session's own tools over MCP (permission check first, as the engine would)
      if (tl && srv && options?.canUseTool) {
        const args = JSON.parse(tl[2]!) as Record<string, unknown>
        const ok = await options.canUseTool(`mcp__boathouse__${tl[1]}`, args, { signal: options.abortController!.signal, toolUseID: 'fake-host-tool' } as never)
        const c = new Client({ name: 'fake-claude', version: '1' })
        try {
          await c.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: Object.fromEntries(Object.entries(srv.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => String(options.env?.[n] ?? ''))])) } }))
          const r = ok?.behavior === 'allow' ? ((await c.callTool({ name: tl[1]!, arguments: args })) as { content: { text?: string }[] }).content.map((x) => x.text ?? '').join(' | ') : 'not allowed'
          push(say(`Fake tool ${tl[1]}: ${r.slice(0, 900)}`))
        } catch (e) { push(say(`Fake tool failed: ${String(e).slice(0, 160)}`)) } finally { void c.close().catch(() => undefined) }
      }
      const rn = /^rename (.+)/is.exec(t.trim()) // e2e: "rename <title>" calls the session's own rename_session tool over MCP, with the tool_use and tool_result rows the CLI would show
      if (rn && srv && options?.canUseTool) {
        const args = { title: rn[1]!.trim() }
        push({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: 'frn', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', id: 'fake-rename', name: 'mcp__boathouse__rename_session', input: args }], stop_reason: null, usage: {} } } as unknown as SDKMessage)
        const ok = await options.canUseTool('mcp__boathouse__rename_session', args, { signal: options.abortController!.signal, toolUseID: 'fake-rename' } as never)
        const c = new Client({ name: 'fake-claude', version: '1' })
        let r = 'not allowed'
        try {
          await c.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: Object.fromEntries(Object.entries(srv.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => String(options.env?.[n] ?? ''))])) } }))
          if (ok?.behavior === 'allow') r = ((await c.callTool({ name: 'rename_session', arguments: args })) as { content: { text?: string }[] }).content.map((x) => x.text ?? '').join(' | ')
        } catch (e) { r = `failed: ${String(e).slice(0, 160)}` } finally { void c.close().catch(() => undefined) }
        push({ ...base, type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'fake-rename', content: r }] } } as unknown as SDKMessage)
      }
      const ag = /^agents (\d+)$/i.exec(t.trim()) // e2e: "agents N" launches N background subagents the way the CLI does (Agent call, "Async agent launched" result, task_started) and ends the turn
      if (ag) for (let k = 1; k <= +ag[1]!; k++) {
        push({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: `fa${k}`, type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', id: `fa-${k}`, name: 'Agent', input: { description: `Fake agent ${k}`, prompt: 'x' } }], stop_reason: null, usage: {} } } as unknown as SDKMessage)
        push({ ...base, type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `fa-${k}`, content: 'Async agent launched successfully.\nagentId: x\nThe agent is working in the background.' }] } } as unknown as SDKMessage)
        push({ ...base, type: 'system', subtype: 'task_started', task_id: `ft-${k}`, tool_use_id: `fa-${k}`, description: `Fake agent ${k}`, task_type: 'local_agent' } as unknown as SDKMessage)
      }
      const fg = /^fgagents (\d+)$/i.exec(t.trim()) // e2e: "fgagents N" starts N FOREGROUND subagents (Agent calls with no result) and leaves the turn open, so a later message is held behind them
      if (fg) fgOpen = true
      if (fg) for (let k = 1; k <= +fg[1]!; k++) push({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: `fg${k}`, type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', id: `ff-${k}`, name: 'Agent', input: { description: `Foreground agent ${k}`, prompt: 'x' } }], stop_reason: null, usage: {} } } as unknown as SDKMessage)
      const bg = /^(stuck |slow )?(command|monitor)s (\d+)$/i.exec(t.trim()) // e2e: "commands N" / "monitors N" start N background shells / Monitor watches (the CLI reports both as local_bash); "stuck commands N" cannot be stopped
      if (bg) for (let k = 1; k <= +bg[3]!; k++) {
        const kind = bg[2]!.toLowerCase(), how = (bg[1] ?? '').trim().toLowerCase(), id = `f${kind[0]}-${how}${k}`, what = `Fake ${how ? `${how} ` : ''}${kind} ${k}`
        launch(id, { id: `call-${id}`, name: kind === 'monitor' ? 'Monitor' : 'Bash', input: { command: 'sleep 999', description: what, ...(kind === 'monitor' ? {} : { run_in_background: true }) } }, { description: what, task_type: 'local_bash' })
      }
      const wf = /^workflow (\d+)$/i.exec(t.trim()) // e2e: "workflow N" runs a workflow script with N agents of its own
      if (wf) {
        launch('fw-1', { id: 'call-fw-1', name: 'Workflow', input: { script: 'export const meta = {}' } }, { description: 'Fake workflow', task_type: 'local_workflow', workflow_name: 'fake-flow', is_backgrounded: undefined })
        for (let k = 1; k <= +wf[1]!; k++) push({ ...base, type: 'system', subtype: 'task_started', task_id: `fwa-${k}`, description: `Workflow agent ${k}`, task_type: 'local_agent', is_backgrounded: true } as unknown as SDKMessage)
      }
      const fc = /^fgcommand$/i.test(t.trim()) // e2e: a command the turn waits for, reported as a task all the same; the turn stays open
      if (fc) {
        fgOpen = true
        push({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: 'm-ffc', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', id: 'call-ffc', name: 'Bash', input: { command: 'npm test', description: 'Foreground command' } }], stop_reason: null, usage: {} } } as unknown as SDKMessage)
        push({ ...base, type: 'system', subtype: 'task_started', task_id: 'ffc-1', tool_use_id: 'call-ffc', description: 'Foreground command', task_type: 'local_bash', is_backgrounded: false } as unknown as SDKMessage)
      }
      const over = /^finish (stuck |slow )?(command|monitor) (\d+)$/i.exec(t.trim())
      if (over) ended(`f${over[2]![0]!.toLowerCase()}-${(over[1] ?? '').trim().toLowerCase()}${over[3]}`, 'completed')
      const fin = /^finish agent (\d+)$/i.exec(t.trim()) // e2e: its task_notification
      if (fin) push({ ...base, type: 'system', subtype: 'task_notification', task_id: `ft-${fin[1]}`, tool_use_id: `fa-${fin[1]}`, status: 'completed', summary: 'Fake agent finished', output_file: '/x' } as unknown as SDKMessage)
      if (!/needs approval/i.test(t) && !fg && !fc) push(done())
      if (/needs approval/i.test(t) && options?.canUseTool) {
        const r = await options.canUseTool('Write', { file_path: '/etc/hosts', content: 'x' }, { signal: options.abortController!.signal, toolUseID: 'fake-tool' } as never)
        push(say(r?.behavior === 'allow' ? 'Fake tool allowed' : 'Fake tool denied'))
        push(done())
      }
    }
  })()
  async function* run(): AsyncGenerator<SDKMessage, void> {
    for (;;) {
      while (queue.length) yield queue.shift()!
      let done = false
      await Promise.race([new Promise<void>((r) => (wake = r)), closed.then(() => { done = true }), stopped.then(() => { done = true })])
      if (done) return
    }
  }
  return Object.assign(run(), { interrupt: async () => undefined, close, stopTask }) as unknown as Query
}
