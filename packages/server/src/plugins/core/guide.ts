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

/** Every boot: pin the skill from the repo file, then enable it once for each Bot (an owner who later removes it keeps it removed). */
export function migrateGuide(ctx: Ctx): void {
  ctx.skills.ensureBuiltin(GUIDE_SKILL, DESCRIPTION, guideText())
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
