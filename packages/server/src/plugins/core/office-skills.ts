import fs from 'node:fs'
import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { parseFrontmatter } from '../../skills.js'
import { resourcePath } from '../../resources.js'

export const OFFICE_SKILLS = ['pptx', 'pptx-edit', 'pptx-research-talk']

/** Every boot: pin the deck skills from the repo files, then enable them once for each Bot (an owner who later removes one keeps it removed). */
export function migrateOfficeSkills(ctx: Ctx): void {
  for (const name of OFFICE_SKILLS) {
    const { meta, body } = parseFrontmatter(fs.readFileSync(resourcePath('docs', 'skills', name, 'SKILL.md'), 'utf8'))
    ctx.skills.ensureBuiltin(name, String(meta.description ?? ''), body)
  }
  let prev: unknown = []
  try { prev = JSON.parse(kvGet(ctx.db, 'officeskills.granted') ?? '[]') } catch { /* corrupt: regrant once */ }
  const done = new Set<string>(Array.isArray(prev) ? prev.filter((x): x is string => typeof x === 'string') : [])
  for (const a of ctx.agents.list()) {
    if (a.kind !== 'bot' || done.has(a.id)) continue
    const missing = OFFICE_SKILLS.filter((s) => !a.skills?.includes(s))
    if (missing.length) ctx.agents.update(a.id, { skills: [...(a.skills ?? []), ...missing] })
    done.add(a.id)
  }
  kvSet(ctx.db, 'officeskills.granted', JSON.stringify([...done]))
}
