import type { Hono } from 'hono'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { brokerFor } from './broker.js'
import { decide, READ_ONLY, type Sensitive } from './policy.js'
import { act, chromeTool, label, prepareChrome } from './tool.js'

const CONFIRM_MS = 70_000 // the extension window times out at 60 s

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
const fail = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] })

/** One MCP call. No Boathouse approval card here, so a policy "ask" goes to the owner as a popup window in the extension itself. */
export async function callChrome(ctx: Ctx, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ isError?: boolean; content: Content[] }> {
  // Same kill switches as the in-app tool path: halted, plugin off, per-tool Block.
  if (ctx.settings.get().halted) return fail('Everything is halted. Chrome control is off until the owner resumes.')
  if (ctx.plugins.isOff('chromectl')) return fail('Your Chrome is turned off in Settings. Ask the owner to turn it on.')
  if (ctx.plugins.policy('chromectl', chromeTool.name) === 'block') return fail('The chrome tool is blocked in Settings. Ask the owner to unblock it.')
  try {
    const i = await prepareChrome(ctx, args, signal)
    const site = String(i._site ?? '')
    ctx.audit.log('chrome_mcp_call', undefined, { action: i.action, site }) // never typed text
    const allowed = i._allowed === true
    if (decide({ allowed, sensitive: i._sensitive as Sensitive | undefined, readOnly: READ_ONLY.has(i.action as string) }) === 'ask') {
      const text = `${label(i)}${site ? ` on ${site}` : ''}${i._sensitive ? ` (${i._sensitive === 'password' ? 'password field' : String(i._sensitive)})` : ''}`
      // Trusted sites change only through the owner routes (Settings / PUT /api/chromectl/sites / in-app Always allow); the extension socket holds a capture token, not owner proof.
      const r = await brokerFor(ctx).send<{ ok: boolean; allowSite?: boolean }>('confirm', { text, site, offerAllowSite: false }, { signal, timeoutMs: CONFIRM_MS })
      if (!r.ok) return fail('The owner declined.')
    }
    const content: Content[] = []
    const text = await act(ctx, i, { signal, attach: (data) => content.push({ type: 'image', data, mimeType: 'image/jpeg' }) })
    return { content: [{ type: 'text', text }, ...content] }
  } catch (e) { return fail(errMsg(e)) }
}

/** `POST /api/chromectl/mcp`: stateless Streamable HTTP MCP server exposing the same `chrome` tool to Claude Code. Owner only (mounted behind ownerOnly). */
export function mcpRoute(app: Hono, ctx: Ctx): void {
  app.all('/api/chromectl/mcp', async (c) => {
    const server = new Server({ name: 'boathouse-chrome', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [{ name: chromeTool.name, description: chromeTool.description, inputSchema: { type: 'object' as const, properties: chromeTool.properties, required: chromeTool.required } }],
    }))
    server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
      if (req.params.name !== chromeTool.name) return fail(`Unknown tool ${req.params.name}`)
      return callChrome(ctx, (req.params.arguments ?? {}) as Record<string, unknown>, extra.signal)
    })
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    await server.connect(transport)
    try { return await transport.handleRequest(c.req.raw) } finally { void server.close() }
  })
}
