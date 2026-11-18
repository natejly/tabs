// Verification server for the human-readable approval cards: a scripted model proposes five tool calls (archive emails, a shell command,
// a file edit, ask_bot, code mode) and Google is faked in-process. No API key, no network.
// Usage: BOATHOUSE_DATA_ROOT=/tmp/x PORT=47123 pnpm exec tsx scripts/approvals-demo.ts   (prints "ready"; SIGTERM to stop)
import fs from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import type { BetaMessage } from '../src/claude.js'
import type { ClaudeClient, TurnRequest } from '../src/claude.js'
import { ensureToken, loadConfig } from '../src/config.js'
import { createCtx, recover } from '../src/ctx.js'
import { createApp } from '../src/http.js'
import { accounts, net, sealRefresh } from '../src/plugins/google/client.js'
import { createFile } from '../src/plugins/files/tools.js'
import { text, toolUse } from '../src/testutil.js'
import { uid } from '../src/util.js'

const root = process.env.BOATHOUSE_DATA_ROOT
if (!root) throw new Error('set BOATHOUSE_DATA_ROOT')
const port = Number(process.env.PORT ?? 0)
if (port < 47000 || port > 48999) throw new Error('PORT must be 47000-48999')
fs.mkdirSync(root, { recursive: true, mode: 0o700 })
process.env.GOOGLE_CLIENT_ID ??= 'cid'
process.env.GOOGLE_CLIENT_SECRET ??= 'cs'

const MAILS: Record<string, [string, string, string]> = {
  m1: ['Your invoice for September', 'Acme Billing <billing@acme.example>', 'Fri, 03 Oct 2026 09:12:00 +0000'],
  m2: ['Re: Lunch on Thursday?', 'Dana Whitfield <dana@example.com>', 'Thu, 02 Oct 2026 16:40:00 +0000'],
  m3: ['<b>You won!</b><img src=x onerror=alert(1)>', 'Promo <promo@shop.example>', 'Tue, 30 Sep 2026 07:00:00 +0000'],
}
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } })
net.fetch = async (input) => {
  const u = new URL(String(input))
  if (u.host === 'oauth2.googleapis.com') return json({ access_token: 'a', expires_in: 3600 })
  const id = /\/messages\/(\w+)$/.exec(u.pathname)?.[1]
  const m = id && MAILS[id]
  if (m) return json({ id, payload: { headers: [['Subject', m[0]], ['From', m[1]], ['Date', m[2]]].map(([name, value]) => ({ name, value })) } })
  return json({})
}

const turned = new Set<string>()
const claude: ClaudeClient = {
  async stream(req: TurnRequest) {
    const first = !turned.has(req.agentId ?? '')
    turned.add(req.agentId ?? '')
    const content = first
      ? [text('Here is what I would like to do. Each step needs your OK.'),
        toolUse(`g${uid()}`, 'gmail_modify', { ids: ['m1', 'm2', 'm3'], archive: true }),
        toolUse(`h${uid()}`, 'host_shell', { command: 'cd ~/Downloads\nrm -rf old-builds\nmkdir -p archive\nmv *.zip archive/\nls -la archive\ndu -sh archive\ndate\necho done\necho next\necho again', cwd: '~/Downloads' }),
        toolUse(`f${uid()}`, 'file_edit', { path: 'notes/plan.md', baseVersion: 1, ops: [{ op: 'replace_all', text: Array.from({ length: 14 }, (_, i) => `Step ${i + 1}: ship it`).join('\n') }] }),
        toolUse(`a${uid()}`, 'ask_bot', { bot: 'Budget', question: 'How much of the Lisbon budget is left after flights?' }),
        toolUse(`e${uid()}`, 'execute', { description: 'Total the invoices from September', code: 'const rows = await tools.gmail_search({ q: "invoice" })\nlet sum = 0\nfor (const r of JSON.parse(rows)) sum += r.amount ?? 0\nreturn sum' })]
      : [text('Understood.')]
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content, stop_reason: first ? 'tool_use' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } as unknown as BetaMessage
  },
  async review() { return { verdict: 'ask', reason: 'demo' } },
}

const cfg = loadConfig({ ...process.env, PORT: String(port) }, root)
const ctx = createCtx({ claude, cfg })
await recover(ctx)
const main = ctx.agents.ensureMain()
if (!ctx.agents.list().some((a) => a.name === 'Budget')) {
  ctx.agents.create({ name: 'Budget', emoji: '💰', color: '#34b36b', instructions: 'Tracks spending, invoices and budgets.', role: 'Spending tracker', roleBy: 'owner' } as never)
  ctx.agents.update(main.id, { plugins: ['core', 'agents', 'google', 'mac', 'files', 'code'], approvalModes: { host_shell: 'needs-approval' } })
  accounts(ctx).put({ id: 'main', email: 'me@example.com', color: '#4ea8de', refresh: sealRefresh(ctx, 'r'), connectedAt: 1 })
  ctx.bridge.machines.put({ machineId: 'demo-mac', label: 'Demo Mac', localRoot: '/Users/demo', supervised: true, lastSeen: Date.now(), localToolPermission: 'ask', platform: 'darwin' } as never) // so host_shell is offered; nothing ever runs
  createFile(ctx, main.id, 'notes/plan.md', 'Old plan\n', 'owner')
  ctx.settings.put({ toolPolicy: { file_edit: 'ask', ask_bot: 'ask', execute: 'ask' } }, 'owner') // the owner's "Ask": these tools wait for a card
}
const token = ensureToken(cfg.dataRoot)
fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ remoteServer: { url: `http://127.0.0.1:${port}`, token }, devMode: false }, null, 2), { mode: 0o600 })
fs.writeFileSync(path.join(root, 'demo-ids.json'), JSON.stringify({ main: main.id }))
serve({ fetch: createApp(ctx, token).fetch, port, hostname: '127.0.0.1' }, () => console.log('ready'))
process.on('SIGTERM', () => { ctx.plugins.stop(); ctx.scheduler.stop(); process.exit(0) })
