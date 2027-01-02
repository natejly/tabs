import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { openRegular } from '../../regularfile.js'
import { uid } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { byName, KINDS, load } from '../vault/store.js'
import { requestSecret } from '../vault/tools.js'
import { own } from './handout.js'
import { targetFor } from './perms.js'
import { real } from './realpath.js'
import { liveRec } from './runner.js'
import { SECRETS_DIR, tempOf } from './sendmedia.js'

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

/** Writes the value to a new owner-only file in the session's temp folder and returns its path. A file already there is replaced, never written through. */
export function writeSecretFile(sid: string, name: string, text: string): string {
  const dir = own(path.join(own(tempOf(sid)), SECRETS_DIR)), file = path.join(dir, name)
  fs.rmSync(file, { force: true })
  const fd = openRegular(path.join(real(os.tmpdir()), path.relative(os.tmpdir(), file)), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL)
  try { fs.writeFileSync(fd, text) } finally { fs.closeSync(fd) }
  return file
}

/** The call as the host receives it. The owner's card decides; nothing runs without them typing the value. */
export async function callSecret(ctx: Ctx, sid: string, args: Record<string, unknown>, signal: AbortSignal): Promise<McpResult> {
  const rec = liveRec(ctx, sid)
  if (!rec) return errResult('This session has ended.')
  const t = targetFor(ctx, rec)
  if (!t) return errResult('The Bot that owns this session no longer exists')
  try {
    const kind = KINDS.find((k) => k === args.kind) ?? 'api_key'
    const out = await requestSecret({ ctx, t, signal, source: rec.source, toolUseId: uid(), toolEntryId: uid() }, { ...args, kind }, `it is saved in the vault and written to a file in this session's temp folder that the coding agent can read for 24 hours; it is not shown in the chat`)
    const s = typeof args.name === 'string' ? byName(ctx, args.name) : undefined
    if (!s || !out.startsWith('Saved')) return { content: [{ type: 'text', text: out }] }
    const fields = await load(ctx, s)
    const entries = Object.entries(fields)
    const file = writeSecretFile(sid, s.name, entries.length === 1 && entries[0]![0] === 'value' ? entries[0]![1] : entries.map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
    setTimeout(() => fs.rmSync(file, { force: true }), SECRET_KEEP_MS).unref()
    void ctx.audit.log('claude_code_request_secret', rec.agentId, { sessionId: rec.id, name: s.name, kind: s.kind })
    return { content: [{ type: 'text', text: `Saved. The value is in ${file} (owner-only, deleted after 24 hours); read it from a shell command, never print it. It is also saved in the vault as ${s.name}.` }] }
  } catch (e) { return errResult(e instanceof Error ? e.message : String(e)) }
}

/**
 * The 24-hour deletion also has to hold across a restart (the timer above is lost with the process) and for a session that ended while the server was down (its host entry is gone, so dropTemp never ran):
 * from boot and the tick, every `secrets/` file under a session temp folder older than 24 hours goes, and an empty folder with it.
 */
export function sweepSecretFiles(now = Date.now(), tmp = os.tmpdir()): void {
  let top: string[] = []
  try { top = fs.readdirSync(tmp) } catch { return }
  for (const n of top) {
    if (!n.startsWith('boathouse-share-')) continue
    const dir = path.join(tmp, n, SECRETS_DIR)
    let files: string[] = []
    try { if (!fs.lstatSync(dir).isDirectory()) continue; files = fs.readdirSync(dir) } catch { continue }
    for (const f of files) {
      const p = path.join(dir, f)
      try { if (now - fs.lstatSync(p).mtimeMs >= SECRET_KEEP_MS) fs.rmSync(p, { force: true }) } catch { /* gone already */ }
    }
    try { fs.rmdirSync(dir) } catch { /* not empty */ }
  }
}
