import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'

export const GUIDE_SKILL = 'boathouse-guide'
export const GUIDE_FILE = fileURLToPath(new URL('../../../../../docs/guide/BOATHOUSE.md', import.meta.url))
const DESCRIPTION = 'How Boathouse works: features, settings, commands — read when the owner asks how to do something in this app or what a feature does'
export const CORE_GUIDE = "If the owner asks about this app's features or settings, read the boathouse-guide skill."

export const guideText = (): string => fs.readFileSync(GUIDE_FILE, 'utf8')

/** Every boot: pin the skill from the repo file, then enable it once for each Bot (an owner who later removes it keeps it removed). */
export function migrateGuide(ctx: Ctx): void {
  ctx.skills.ensureBuiltin(GUIDE_SKILL, DESCRIPTION, guideText())
  let prev: unknown = []
  try { prev = JSON.parse(kvGet(ctx.db, 'guide.granted') ?? '[]') } catch { /* corrupt: regrant once */ }
  const done = new Set<string>(Array.isArray(prev) ? prev.filter((x): x is string => typeof x === 'string') : [])
  for (const a of ctx.agents.list()) {
    if (a.kind !== 'bot' || done.has(a.id)) continue
    if (!a.skills?.includes(GUIDE_SKILL)) ctx.agents.update(a.id, { skills: [...(a.skills ?? []), GUIDE_SKILL] })
    done.add(a.id)
  }
  kvSet(ctx.db, 'guide.granted', JSON.stringify([...done]))
}
