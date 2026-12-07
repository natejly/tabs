import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { CodeAttachmentRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

/**
 * Pictures a tool returned (a screenshot, an image Read): kept beside the session so its tool row can show them. Their own folder, not the owner's attachments,
 * so they never count against what the owner may upload. Owner-only reads (routes.claude.ts); removed with the session.
 */
const MAX_BYTES = 4 * 1024 * 1024
const PER_SESSION = 60
const MIME: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
export const NAME = /^[0-9a-f]{16}\.(png|jpg|gif|webp)$/
const dir = (ctx: Ctx, sid: string): string => path.join(ctx.cfg.dataRoot, 'claude-code', 'tool-images', sid.replace(/[^\w-]/g, '_'))

/** The image blocks of a tool_result's content, stored; their refs for the event. */
export function keepImages(ctx: Ctx, sid: string, content: unknown): CodeAttachmentRef[] {
  if (!Array.isArray(content)) return []
  const out: CodeAttachmentRef[] = []
  for (const b of content as { type?: string; source?: { type?: string; media_type?: string; data?: string } }[]) {
    if (b?.type !== 'image' || b.source?.type !== 'base64' || typeof b.source.data !== 'string') continue
    const ext = MIME[b.source.media_type ?? '']
    if (!ext) continue
    const bytes = Buffer.from(b.source.data, 'base64')
    if (!bytes.length || bytes.length > MAX_BYTES) continue
    const d = dir(ctx, sid)
    fs.mkdirSync(d, { recursive: true, mode: 0o700 })
    if (fs.readdirSync(d).length >= PER_SESSION) break
    const name = `${crypto.randomBytes(8).toString('hex')}.${ext}`
    fs.writeFileSync(path.join(d, name), bytes, { mode: 0o600, flag: 'wx' })
    out.push({ id: name, name: `Image ${out.length + 1}`, kind: 'image', mime: b.source.media_type!, size: bytes.length })
  }
  return out
}

export function readImage(ctx: Ctx, sid: string, name: string): { bytes: Buffer; mime: string } | undefined {
  if (!NAME.test(name)) return undefined
  const f = path.join(dir(ctx, sid), name)
  const st = fs.lstatSync(f, { throwIfNoEntry: false })
  if (!st?.isFile()) return undefined
  const ext = name.split('.').pop()!
  return { bytes: fs.readFileSync(f), mime: Object.entries(MIME).find(([, e]) => e === ext)![0] }
}

export const dropImages = (ctx: Ctx, sid: string): void => void fs.rmSync(dir(ctx, sid), { recursive: true, force: true })
