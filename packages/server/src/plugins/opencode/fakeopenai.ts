import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

/**
 * A local OpenAI-compatible chat server for tests: OpenCode is pointed at it as a custom provider, so no test ever reaches a real model provider.
 * The last user message steers it: `SHELL: <cmd>`, `WRITE: <path>|<text>`, `READ: <path>`, `FETCH: <url>` each make one tool call; `CALLS: <tool name regex>|<json args>;...` calls any listed tools (MCP ones included) in one step; `SLOW:` holds the answer for 30 s (a long turn to stop); a prompt asking for a JSON schema gets `{"ok":true}` in a code fence; `FAILNOW` answers 401.
 * After a tool result it says what the tool returned; anything else gets a greeting.
 */
export interface FakeOpenAI { url: string; port: number; /** Every chat request body, in order (OpenCode's own title-generator calls are counted in `titles`, not listed). */ titles: number; requests: { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] }[]; close(): Promise<void> }

const text = (m: { content?: unknown } | undefined): string => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? (m!.content as { text?: string }[]).map((p) => p.text ?? '').join('') : '')

export function startFakeOpenAI(port = 0): Promise<FakeOpenAI> {
  const requests: FakeOpenAI['requests'] = []
  let titles = 0
  let n = 0
  const server = http.createServer((req, res) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => {
      const slow = !req.url?.endsWith('/models') && /SLOW:/.test(b) && !/title generator/i.test(b)
      const run = (): void => {
      if (res.destroyed) return
      if (req.url?.endsWith('/models')) { res.setHeader('content-type', 'application/json'); return void res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-1', object: 'model' }] })) }
      const j = JSON.parse(b || '{}') as FakeOpenAI['requests'][number]
      const title = /title generator/i.test(text(j.messages[0]))
      if (!title) requests.push(j); else titles++
      const last = j.messages[j.messages.length - 1]
      const u = text(last)
      if (!title && /FAILNOW/.test(JSON.stringify(j.messages))) { res.writeHead(401, { 'content-type': 'application/json' }); return void res.end(JSON.stringify({ error: { message: 'fake provider refused', type: 'invalid_request_error' } })) }
      const send = (delta: Record<string, unknown>, finish?: string): boolean => res.write(`data: ${JSON.stringify({ id: `c${n}`, object: 'chat.completion.chunk', created: 1, model: 'fake-1', choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const tool = (re: RegExp, name: RegExp, args: (m: RegExpExecArray) => Record<string, unknown>): boolean => {
        const m = re.exec(u)
        const fn = (j.tools ?? []).map((t) => t.function.name).find((t) => name.test(t))
        if (!m || !fn || last?.role === 'tool') return false
        send({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${n++}`, type: 'function', function: { name: fn, arguments: JSON.stringify(args(m)) } }] })
        send({}, 'tool_calls')
        return true
      }
      /** One step with several tool calls: `CALLS: name|{json};name|{json}`. */
      const many = (): boolean => {
        const m = /CALLS:(.*)/.exec(u)
        if (!m || last?.role === 'tool') return false
        const calls = m[1]!.split(';').map((c) => c.trim()).filter(Boolean).flatMap((c, i) => {
          const [re, ...rest] = c.split('|')
          const fn = (j.tools ?? []).map((t) => t.function.name).find((t) => new RegExp(re!.trim()).test(t))
          return fn ? [{ index: i, id: `call_${n++}`, type: 'function', function: { name: fn, arguments: rest.join('|') || '{}' } }] : []
        })
        if (!calls.length) return false
        send({ role: 'assistant', tool_calls: calls })
        send({}, 'tool_calls')
        return true
      }
      if (title) { send({ role: 'assistant', content: 'Fake title' }); send({}, 'stop') }
      else if (/JSON schema/.test(u)) { send({ role: 'assistant', content: '```json\n{"ok": true}\n```' }); send({}, 'stop') }
      else if (last?.role === 'tool') { send({ role: 'assistant', content: `tool said: ${u.slice(0, 300)}` }); send({}, 'stop') }
      else if (!(many() || tool(/SHELL:(.*)/, /^shell$/, (m) => ({ command: m[1]!.trim(), description: 'fake' })) || tool(/WRITE:([^|]*)\|(.*)/, /^write$/, (m) => ({ path: m[1]!.trim(), content: m[2] })) || tool(/READ:(.*)/, /^read$/, (m) => ({ path: m[1]!.trim() })) || tool(/FETCH:(.*)/, /^webfetch$/, (m) => ({ url: m[1]!.trim() })))) { send({ role: 'assistant', content: 'Hello from the fake provider.' }); send({}, 'stop') }
      res.write(`data: ${JSON.stringify({ id: 'u', object: 'chat.completion.chunk', created: 1, model: 'fake-1', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`)
      res.end('data: [DONE]\n\n')
      }
      if (slow) { const t = setTimeout(run, 30_000); t.unref(); res.on('close', () => clearTimeout(t)) } else run()
    })
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    const p = (server.address() as { port: number }).port
    resolve({ url: `http://127.0.0.1:${p}/v1`, port: p, requests, get titles() { return titles }, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(() => r()))) })
  }))
}

/** The isolated OpenCode config that points at the fake: written under BOATHOUSE_OPENCODE_HOME's `config` dir. The fake is also the default model, so nothing falls back to OpenCode's free public provider. */
export function writeFakeConfig(home: string, baseURL: string): void {
  const dir = path.join(home, 'config', 'opencode')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'opencode.json'), JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    model: 'fake/fake-1', // the default too: nothing can fall back to OpenCode's free public provider
    providers: { fake: { name: 'Fake', package: '@opencode/ai/providers/openai-compatible', settings: { apiKey: 'x', baseURL }, models: { 'fake-1': { modelID: 'fake-1', name: 'Fake 1', capabilities: { tools: true, input: ['text'], output: ['text'] }, limit: { context: 100_000, output: 4096 } } } } },
  }, null, 1))
}

if (process.argv[1]?.endsWith('fakeopenai.ts') || process.argv[1]?.endsWith('fakeopenai.js')) {
  const f = await startFakeOpenAI(Number(process.argv[2] ?? 0))
  console.log(f.url)
}
