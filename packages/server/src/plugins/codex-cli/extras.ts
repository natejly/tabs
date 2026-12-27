import os from 'node:os'
import path from 'node:path'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { profileEnv } from '../claude-code/profiles.js'
import { keepImage, tempOf } from '../claude-code/sendmedia.js'
import { announceMedia } from '../claude-code/codenotify.js'
import { save } from '../claude-code/save.js'
import { codexEnv } from './cli.js'
import type { Rec } from '../claude-code/store.js'

/** The owner's `/compact`: an app-server request, not words for the model. */
export const isCompact = (content: unknown): boolean => {
  const t = typeof content === 'string' ? content : Array.isArray(content) && content.length === 1 ? (content[0] as { text?: unknown }).text : undefined
  return typeof t === 'string' && /^\/compact\s*$/.test(t.trim())
}

type Ask = { question?: unknown; options?: unknown }
const MAX_ASIDES = 3
/** A question Codex does not wait for, as a card in the tab (never `waiting`). Takes both shapes: `requestUserInput` (options are objects) and an async agent message (`title`, string options). */
export function addAside(ctx: Ctx, rec: Rec, id: string, list: Ask[]): string | undefined {
  const questions = list.slice(0, 4).map((q) => ({
    question: String(q.question ?? '').slice(0, 500),
    options: (Array.isArray(q.options) ? q.options : []).map((o) => String(typeof o === 'string' ? o : (o as { label?: unknown } | null)?.label ?? '').slice(0, 80)).filter(Boolean).slice(0, 4),
  })).filter((q) => q.question)
  if (!questions.length) return undefined
  const had: NonNullable<CodeSession['asides']> = (rec.asides ?? []).filter((a) => a.id !== id)
  rec.asides = [...had, { id, questions }].slice(-MAX_ASIDES)
  save(ctx, rec, true)
  return questions[0]!.question
}

/** A finished `imageGeneration` item as the tab's media row. Codex sends the bytes, and names the file it saved; a file is read only from its own image folder, the session's folder or temp folder. */
export function imageRow(ctx: Ctx, rec: Rec, it: Record<string, any>): Extract<CodeEvent, { kind: 'media' }> | undefined {
  const bytes = typeof it.result === 'string' && it.result.length > 100 ? Buffer.from(it.result, 'base64') : undefined
  const file = !rec.remote && typeof it.savedPath === 'string' ? it.savedPath : undefined // another computer's file is not ours to read
  if (it.failure || (!bytes && !file)) return undefined
  const home = profileEnv(ctx, rec)?.CODEX_HOME ?? codexEnv(process.env).CODEX_HOME ?? path.join(os.homedir(), '.codex')
  const ref = keepImage(ctx, rec, { ...(bytes ? { bytes } : {}), ...(file ? { file } : {}), roots: [path.join(home, 'generated_images'), rec.cwd, tempOf(rec.id)] })
  if (!ref) return undefined
  announceMedia(ctx, rec, 'an image')
  return { kind: 'media', items: [ref] } as Extract<CodeEvent, { kind: 'media' }>
}
