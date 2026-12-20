import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { byName, KINDS, load } from '../vault/store.js'
import { requestSecret } from '../vault/tools.js'
import { targetFor } from './perms.js'
import { liveRec } from './runner.js'
import { tempOf } from './sendmedia.js'

/**
 * `request_secret`: the coding agent asks the owner for an API key, token or password in a private card (the same card a Bot's vault_request shows) instead of asking in chat.
 * The value is typed into the card, saved in the vault and written to an owner-only file in the session's own temp folder, which a shell command can read; it is deleted after 24 hours and when
 * the session ends (dropTemp). It never enters the transcript. Served by the session's own loopback `boathouse` host (browsermcp.ts); the session is fixed by the host, never by an argument.
 */
export const SECRET_TOOL = 'request_secret'
export const SECRET_NAME = `mcp__boathouse__${SECRET_TOOL}`
export const SECRET_KEEP_MS = 24 * 3600_000

export const secretTool = (): McpTool => ({
  name: SECRET_TOOL,
  description: 'Ask the owner for a secret (API key, token, password) in a private card instead of asking in chat. They type it into the card; you never see it in the conversation. ' +
    'It is saved in the vault and also written to an owner-only file whose path this returns, so a shell command can read it (for example `export TOKEN=$(cat <path>)`); never print it, commit it or put it in a file of the project. The file is deleted after 24 hours.',
  inputSchema: {
    type: 'object', required: ['name', 'note'], additionalProperties: false,
    properties: {
      name: { type: 'string', description: 'Slug: a-z, 0-9, - or _ (up to 40 characters)' },
      kind: { type: 'string', enum: [...KINDS], description: 'Kind of secret (default api_key)' },
      note: { type: 'string', description: 'What it is for, shown to the owner on the card' },
    },
  },
})

/** The call as the host receives it. The owner's card decides; nothing runs without them typing the value. */
export async function callSecret(ctx: Ctx, sid: string, args: Record<string, unknown>, signal: AbortSignal): Promise<McpResult> {
  const rec = liveRec(ctx, sid)
  if (!rec) return errResult('This session has ended.')
  const t = targetFor(ctx, rec)
  if (!t) return errResult('The Bot that owns this session no longer exists')
  try {
    const kind = KINDS.find((k) => k === args.kind) ?? 'api_key'
    const out = await requestSecret({ ctx, t, signal, source: rec.source, toolUseId: uid(), toolEntryId: uid() }, { ...args, kind })
    const s = typeof args.name === 'string' ? byName(ctx, args.name) : undefined
    if (!s || !out.startsWith('Saved')) return { content: [{ type: 'text', text: out }] }
    const fields = await load(ctx, s)
    const dir = path.join(tempOf(sid), 'secrets')
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, s.name)
    const entries = Object.entries(fields)
    fs.writeFileSync(file, entries.length === 1 && entries[0]![0] === 'value' ? entries[0]![1] : entries.map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })
    setTimeout(() => fs.rmSync(file, { force: true }), SECRET_KEEP_MS).unref()
    void ctx.audit.log('claude_code_request_secret', rec.agentId, { sessionId: rec.id, name: s.name, kind: s.kind })
    return { content: [{ type: 'text', text: `Saved. The value is in ${file} (owner-only, deleted after 24 hours); read it from a shell command, never print it. It is also saved in the vault as ${s.name}.` }] }
  } catch (e) { return errResult(e instanceof Error ? e.message : String(e)) }
}
