import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

/** A safe single path segment: no directories, no leading dot, plain characters only, extension kept. */
export function sanitizeName(raw: string): string {
  const base = raw.replace(/\\/g, '/').split('/').pop() ?? ''
  const clean = base.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').replace(/_+/g, '_')
  if (!clean) return 'file'
  if (clean.length <= 80) return clean
  const ext = path.extname(clean).slice(0, 12)
  return clean.slice(0, 80 - ext.length) + ext
}

const Upload = z.object({ name: z.string().min(1).max(300), dataBase64: z.string().min(1) })

/** Writes one file under `<dir>/<random id>/<clean name>` and returns its absolute path. Throws HttpError on bad or oversized data. */
export function saveAttachment(dir: string, name: string, dataBase64: string): { path: string; name: string; size: number } {
  if (dataBase64.length > Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 8) throw new HttpError(413, 'That file is over 20 MB')
  const buf = Buffer.from(dataBase64, 'base64')
  if (buf.length === 0) throw new HttpError(400, 'That file is empty')
  if (buf.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'That file is over 20 MB')
  const clean = sanitizeName(name)
  const folder = path.join(dir, crypto.randomUUID())
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  const file = path.join(folder, clean)
  fs.writeFileSync(file, buf, { mode: 0o600 })
  return { path: file, name: clean, size: buf.length }
}

/** Files the owner attaches to a coding session. They live in the plugin's data dir, outside any repo, and the message carries only their absolute paths (the CLIs read images from a path). Shared by Claude Code, Codex and Cursor. */
export function attachmentRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/claude-code/attachments', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Upload.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Send a file name and its base64 data')
    return c.json(saveAttachment(path.join(ctx.cfg.dataRoot, 'claude-code', 'attachments'), p.data.name, p.data.dataBase64))
  })
}
