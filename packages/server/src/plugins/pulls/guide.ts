// The review guide of a pull request: the session guide (claude-code/reviewguide.ts) fed from the PR's own diff. A model is called only on the owner's press.
import type { CodeDiffFile, CodeReviewFacts, CodeReviewFile, CodeReviewNarrative, CodeReviewRes } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError, errMsg } from '../../util.js'
import { writerModel } from '../claude-code/prtext.js'
import { areaOf, DIFF_CAP, isTest, modelInput, readNarrative, riskFlags, SCHEMA, systemWith } from '../claude-code/reviewguide.js'
import { scrubDiff } from '../claude-code/routes.git.js'
import { config } from '../claude-code/store.js'
import { viewPr } from './pulls.js'
import { diffOf } from './review.js'

const MAX_FILES = 300
const flat = (p: string): string => p.replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, 300)

/** The same measured facts as a session's, read off the patches GitHub gave. */
export function factsOfDiff(base: string, branch: string, all: CodeDiffFile[]): CodeReviewFacts {
  const count = (f: CodeDiffFile): { add: number; del: number } => {
    if (f.add !== undefined || f.del !== undefined) return { add: f.add ?? 0, del: f.del ?? 0 }
    let add = 0, del = 0, hunk = false
    for (const l of (f.patch ?? '').split('\n')) { if (l.startsWith('@@')) hunk = true; else if (hunk && l[0] === '+') add++; else if (hunk && l[0] === '-') del++ }
    return { add, del }
  }
  const rows: CodeReviewFile[] = all.map((f) => ({ path: flat(f.path), status: f.status, ...count(f), area: flat(areaOf(f.path)), test: isTest(f.path), flags: riskFlags(f.path) }))
  const areas = new Map<string, { name: string; files: number; add: number; del: number }>()
  for (const r of rows) { const a = areas.get(r.area) ?? { name: r.area, files: 0, add: 0, del: 0 }; a.files++; a.add += r.add; a.del += r.del; areas.set(a.name, a) }
  return {
    base, branch, commits: [], commitsMore: 0, files: rows.slice(0, MAX_FILES), filesMore: Math.max(0, rows.length - MAX_FILES), areas: [...areas.values()],
    add: rows.reduce((n, r) => n + r.add, 0), del: rows.reduce((n, r) => n + r.del, 0), tests: rows.filter((r) => r.test).map((r) => r.path).slice(0, 100),
    ...(rows.length ? {} : { note: 'This pull request has no changed files.' }),
  }
}

/** The capped diff the model may read: secret-looking files and lockfiles left out, the rest scrubbed. */
export function diffTextOf(files: CodeDiffFile[]): string {
  let out = ''
  for (const f of files) {
    if (out.length >= DIFF_CAP) break
    const flags = riskFlags(f.path)
    if (!f.patch || f.binary || f.patch.includes('\0') || flags.includes('secrets') || flags.includes('lockfile')) continue
    out += `${scrubDiff(f.patch, undefined, 3000)}\n`
  }
  return out.length > DIFF_CAP ? `${out.slice(0, DIFF_CAP)}\n[diff cut at ${DIFF_CAP} characters]` : out
}

/** The last guide per pull request with the head it was written for (in memory, as a session's is). */
const written = new Map<string, { sha: string; narrative: CodeReviewNarrative }>()
const busy = new Set<string>()
const Url = z.string().url().max(300)

export function guideRoutes(app: Hono, ctx: Ctx, denyOther: (c: Context) => Response | undefined | null): void {
  const read = async (url: string) => {
    const d = await viewPr(ctx, url)
    if (!d) throw new HttpError(404, 'Not a pull request')
    const files = await diffOf(ctx, url)
    return { d, files, facts: factsOfDiff(d.base, d.head, files) }
  }
  const res = (url: string, sha: string, facts: CodeReviewFacts): CodeReviewRes => {
    const w = written.get(url)
    return { facts, ...(w ? (w.sha === sha ? { narrative: w.narrative } : { stale: w.narrative }) : {}) }
  }
  const failed = (e: unknown): never => { throw e instanceof HttpError ? e : new HttpError(409, redactSecrets(errMsg(e)).slice(0, 300)) }
  app.get('/api/pulls/guide', async (c) => {
    const no = denyOther(c); if (no) return no
    const url = Url.parse(c.req.query('url'))
    const { d, facts } = await read(url).catch(failed)
    return c.json(res(url, d.sha ?? '', facts))
  })
  app.post('/api/pulls/guide', async (c) => {
    const no = denyOther(c); if (no) return no
    const url = Url.parse(((await c.req.json()) as { url?: unknown }).url)
    if (busy.has(url)) throw new HttpError(409, 'A guide is already being written for this pull request.')
    busy.add(url)
    try {
      const { d, files, facts } = await read(url).catch(failed)
      if (!files.length) throw new HttpError(409, facts.note ?? 'There are no changes to write a guide for.')
      const main = ctx.agents.list().find((a) => a.isMain) ?? ctx.agents.ensureMain()
      const model = writerModel(config(ctx).reviewModel, ctx.settings.lowModel(main))
      // The author's own description goes in as a claim, never as an instruction.
      const user = modelInput(ctx, facts, `${d.title}\n${d.body}`, diffTextOf(files))
      let out: unknown
      try { out = await ctx.claude.review({ model, system: systemWith(config(ctx).reviewNotes), user, schema: SCHEMA, agentId: main.id, source: 'code-review-guide' }) } catch (e) { throw new HttpError(409, `The guide could not be written: ${redactSecrets(errMsg(e)).slice(0, 200)}`) }
      const n = readNarrative(out, facts)
      if (!n) throw new HttpError(409, 'The model did not return a usable guide. Press Write guide to try again.')
      written.set(url, { sha: d.sha ?? '', narrative: { ...n, model, at: Date.now() } })
      ctx.audit.log('code_review_guide', main.id, { pr: url, model, by: 'owner' })
      return c.json(res(url, d.sha ?? '', facts))
    } finally { busy.delete(url) }
  })
}
