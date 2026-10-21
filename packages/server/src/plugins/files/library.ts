import type { BotFile, LibraryItem } from '@grokbot/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import type { Target, TurnState } from '../../tools/types.js'
import { cleanName } from '../../uploads/detect.js'
import { HttpError } from '../../util.js'
import { bytes, createFile, files, versions } from './tools.js'

// ---- the plugin's Library listing ----
const CODE_EXT = new Set(['py', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'sh', 'bash', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'rb', 'php', 'sql', 'html', 'css', 'yaml', 'yml', 'toml', 'xml'])
const extOf = (n: string) => /\.([a-z0-9]+)$/i.exec(n)?.[1]?.toLowerCase() ?? ''

export const authorOf = (ctx: Ctx, f: BotFile): 'bot' | 'owner' =>
  f.author ?? (f.delivered ? 'bot' : f.blobId ? 'owner' : versions(ctx).get(`${f.id}:1`)?.author === 'agent' ? 'bot' : 'owner')

export function libraryItems(ctx: Ctx, q: { agentId?: string }): (LibraryItem & { text?: string })[] {
  return files(ctx).list(q.agentId).map((f) => {
    const author = authorOf(ctx, f)
    return {
      id: f.id, pluginId: 'files', ...(f.ownerKind ? {} : { agentId: f.agentId }), title: f.name, mime: f.mediaType, size: bytes(f), createdAt: f.createdAt, updatedAt: f.updatedAt, author,
      kind: author === 'owner' && f.blobId ? 'upload' : CODE_EXT.has(extOf(f.name)) ? 'code' : 'file',
      ...(f.autoSaved ? { autoSaved: true } : {}), ...(f.delivered ? { delivered: true } : {}),
      open: { type: 'file', id: f.id, version: f.version, fileKind: f.kind },
      ...(f.source || f.kind === 'image' || f.kind === 'other' ? {} : { text: f.text }),
    } satisfies LibraryItem & { text?: string }
  })
}

// ---- auto-save: a long standalone reply becomes a Bot file ----
const AUTO_KEY = 'library.autosave'
export const autoSaveOn = (ctx: Ctx): boolean => kvGet(ctx.db, AUTO_KEY) !== '0'
export const DOC_WORDS = 1500, CODE_LINES = 80

const LANG_EXT: Record<string, string> = {
  python: 'py', py: 'py', typescript: 'ts', ts: 'ts', tsx: 'tsx', javascript: 'js', js: 'js', jsx: 'jsx', bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', go: 'go', rust: 'rs', rs: 'rs',
  java: 'java', kotlin: 'kt', swift: 'swift', c: 'c', cpp: 'cpp', 'c++': 'cpp', ruby: 'rb', php: 'php', sql: 'sql', html: 'html', css: 'css', yaml: 'yaml', yml: 'yml', toml: 'toml', xml: 'xml', json: 'json', csv: 'csv', markdown: 'md', md: 'md', text: 'txt',
}
export const extForLang = (lang: string): string => LANG_EXT[lang.trim().toLowerCase()] ?? 'txt'

const FENCE = /^```([^\n`]*)\n([\s\S]*?)\n```[ \t]*$/gm
/**
 * Conservative: save only a reply that is, in effect, one deliverable. Either more than 1,500 words of structured markdown
 * (at least two headings), or one fenced code block of 80+ lines that makes up most of the reply. Chat, lists of steps and
 * short snippets never qualify.
 */
export function autoSavePlan(reply: string): { name: string; text: string } | undefined {
  const text = reply.trim()
  const blocks = [...text.matchAll(FENCE)]
  const big = blocks.filter((b) => b[2]!.split('\n').length >= CODE_LINES)
  if (big.length === 1 && blocks.length === 1 && big[0]![0].length > text.length * 0.7) {
    const lang = big[0]![1]!.trim().split(/\s/)[0] ?? ''
    const ext = extForLang(lang)
    return { name: `${lang ? lang.toLowerCase().replace(/[^a-z0-9]/g, '') || 'code' : 'code'}-${ext === 'txt' ? 'snippet' : 'file'}.${ext}`, text: big[0]![2]! }
  }
  const prose = text.replace(/```[\s\S]*?```/g, ' ')
  const words = prose.split(/\s+/).filter(Boolean).length
  const headings = text.match(/^#{1,3} \S.*$/gm) ?? []
  if (words > DOC_WORDS && headings.length >= 2) {
    const title = (headings[0]!.replace(/^#+\s*/, '').replace(/[^\w\s-]/g, '').trim().slice(0, 60) || 'Document').replace(/\s+/g, ' ')
    return { name: `${title}.md`, text }
  }
  return undefined
}

/** The files plugin's `turnEnd`: when auto-save is on, keep a standalone deliverable the Bot just wrote in chat. */
export async function autoSaveTurn(ctx: Ctx, t: Target, turn: TurnState, finalText: string): Promise<void> {
  if (turn.quiet || !autoSaveOn(ctx) || !ctx.plugins.idsFor(t.agent).includes('files')) return
  const plan = autoSavePlan(finalText)
  if (!plan) return
  const taken = new Set(files(ctx).list(t.agent.id).map((f) => f.name))
  let name = cleanName(plan.name)
  if (taken.has(name)) name = name.replace(/(\.[a-z0-9]+)$/i, ` ${new Date().toISOString().slice(0, 16).replace('T', ' ')}$1`)
  try {
    const f = createFile(ctx, t.agent.id, name, plan.text, 'agent', [...turn.sources][0], undefined, { kind: kindFor(name), autoSaved: true })
    ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'notice', text: `Auto-saved to the Library as ${f.name}. Turn this off in the Library.` }, t.author)
  } catch (e) {
    console.warn('[files] auto-save skipped:', (e as Error).message)
  }
}
const kindFor = (name: string): BotFile['kind'] => (['md', 'csv', 'json'].includes(extOf(name)) ? (extOf(name) as 'md' | 'csv' | 'json') : 'txt')

// ---- routes: Save to Library from chat, and the auto-save switch ----
export function libraryRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/library/settings', (c) => c.json({ autoSave: autoSaveOn(ctx) }))
  app.put('/api/library/settings', async (c) => {
    const { autoSave } = z.object({ autoSave: z.boolean() }).parse(await c.req.json())
    kvSet(ctx.db, AUTO_KEY, autoSave ? '1' : '0')
    return c.json({ autoSave })
  })
  /** "Save to Library" on a message, code block or table: a Bot file made by the Bot, named by what it is. */
  app.post('/api/library/save', async (c) => {
    const b = z.object({
      agentId: z.string(), text: z.string().min(1).max(1_048_576),
      format: z.enum(['md', 'code', 'csv']).default('md'), lang: z.string().max(30).optional(), name: z.string().max(200).optional(),
    }).parse(await c.req.json())
    const agent = ctx.agents.get(b.agentId)
    if (!agent) throw new HttpError(404, 'No such Bot')
    if (!ctx.plugins.idsFor(agent).includes('files')) throw new HttpError(400, 'Turn on the Files plugin to save to the Library')
    const ext = b.format === 'code' ? extForLang(b.lang ?? '') : b.format
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
    const base = b.name ? cleanName(b.name).replace(/\.[a-z0-9]+$/i, '') : b.format === 'md' ? (/^#{1,3} (.+)$/m.exec(b.text)?.[1] ?? b.text.split('\n')[0]!).replace(/[^\w\s-]/g, '').trim().slice(0, 50) || 'Saved reply' : b.format === 'csv' ? 'Table' : 'Code'
    let name = `${base}.${ext}`
    if (files(ctx).list(agent.id).some((f) => f.name === name)) name = `${base} ${stamp}.${ext}`
    try {
      return c.json(createFile(ctx, agent.id, name, b.text, 'owner', undefined, undefined, { kind: kindFor(name), author: 'bot' }))
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
  })
}
