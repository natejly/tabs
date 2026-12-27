import fs from 'node:fs'
import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { resourcePath } from '../../resources.js'
import { rawCtx } from '../../rawctx.js'

export const GUIDE_SKILL = 'boathouse-guide'
export const GUIDE_FILE = resourcePath('docs', 'guide', 'BOATHOUSE.md')
const DESCRIPTION = 'How Tabs works: features, settings, commands — read when the owner asks how to do something in this app or what a feature does'
export const CORE_GUIDE = "If the owner asks about this app's features or settings, read the boathouse-guide skill."

export const guideText = (): string => fs.readFileSync(GUIDE_FILE, 'utf8')

/** Sections a Bot gets with the skill itself; the others are files it reads when the question is about them. */
const FIRST = ['Concepts', 'Chat basics', 'Slash commands', 'Troubleshooting']

/** The guide as a skill: one file for each section, so it never grows past what one SKILL.md may hold (skills.ts), and a Bot reads the page it needs instead of all of it. */
export function guideSkill(text = guideText()): { body: string; files: Record<string, string> } {
  const [intro, ...sections] = text.split(/^(?=## )/m)
  const files: Record<string, string> = {}
  const first: string[] = [], list: string[] = []
  for (const s of sections) {
    const title = /^## (.*)/.exec(s)![1]!.trim()
    if (FIRST.includes(title)) { first.push(s); continue }
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    let file = `${slug}.md`
    for (let i = 2; files[file] !== undefined; i++) file = `${slug}-${i}.md`
    files[file] = s
    const parts = [...s.matchAll(/^### (.*)/gm)].map((m) => m[1]!.trim())
    list.push(`- \`${file}\`: ${title}${parts.length ? ` (${parts.join('; ')})` : ''}`)
  }
  return { files, body: `${intro}${first.join('')}\n\n## The other sections\n\nEach is a file of this skill. Read the one the question is about with skill_file {name: "${GUIDE_SKILL}", path} before you answer; do not answer from its title.\n\n${list.join('\n')}\n` }
}

/** Every boot: pin the skill from the repo file, then enable it once for each Bot (an owner who later removes it keeps it removed). */
export function migrateGuide(ctx: Ctx): void {
  const { body, files } = guideSkill()
  ctx.skills.ensureBuiltin(GUIDE_SKILL, DESCRIPTION, body, files)
  grantOnce(ctx, GUIDE_SKILL, 'guide.granted')
}

/** Enable a built-in skill once for each Bot, remembered under `key` (an owner who later removes it keeps it removed). */
export function grantOnce(ctx: Ctx, skill: string, key: string): void {
  let prev: unknown = []
  try { prev = JSON.parse(kvGet(ctx.db, key) ?? '[]') } catch { /* corrupt: regrant once */ }
  const done = new Set<string>(Array.isArray(prev) ? prev.filter((x): x is string => typeof x === 'string') : [])
  for (const a of ctx.agents.list()) {
    if (a.kind !== 'bot' || done.has(a.id)) continue
    if (!a.skills?.includes(skill)) rawCtx(ctx).agents.update(a.id, { skills: [...(a.skills ?? []), skill] })
    done.add(a.id)
  }
  kvSet(ctx.db, key, JSON.stringify([...done]))
}
