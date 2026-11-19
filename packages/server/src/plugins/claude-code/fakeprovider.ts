import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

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
  const push = (m: SDKMessage) => { queue.push(m); wake() }
  const closed = new Promise<void>((r) => options?.abortController?.signal.addEventListener('abort', () => r()))
  let close = (): void => {}
  const stopped = new Promise<void>((r) => (close = r))
  void (async () => {
    let first = true
    for await (const m of prompt) {
      if (first) { first = false; continue } // the brief
      const c = (m.message as { content?: unknown }).content
      const t = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b as { text?: string }).text ?? '').join('') : ''
      if (m.priority === 'now') push(done()) // a steer: like the CLI, the turn in flight is aborted with a result of its own, then the steer is answered
      const sent = Array.isArray(c) ? c.map((b) => (b as { type?: string }).type).filter((k) => k && k !== 'text') : [] // pictures and PDFs that came with the words (attachmap.ts)
      push(say(`Fake session got: ${t.replace(/</g, '\u2039')}${sent.length ? ` [attached: ${sent.join(', ')}]` : ''}`))
      const g = /^\/goal (.+)$/s.exec(t.trim()) // Claude Code's own /goal reports the goal it keeps with an active_goal message
      if (g) push({ ...base, type: 'active_goal', value: /^clear$/i.test(g[1]!) ? null : { condition: g[1]!, iterations: 0, set_at: Date.now(), tokens_at_start: 0 } } as unknown as SDKMessage)
      if (!/needs approval/i.test(t)) push(done())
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
  return Object.assign(run(), { interrupt: async () => undefined, close }) as unknown as Query
}
