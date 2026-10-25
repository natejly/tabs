import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { parseFrontmatter } from '../../skills.js'
import { resourcePath } from '../../resources.js'
import { CODING_SKILL } from './gate.js'

const FILE = resourcePath('docs', 'skills', 'coding', 'SKILL.md')
const DESCRIPTION = 'Use when the user asks for any code change, bug fix, review, build, or QA in a repo.'
const FLAG = 'coding.main'

export const codingBody = (): string => parseFrontmatter(fs.readFileSync(FILE, 'utf8')).body

/** Pin the shipped skill, then enable it once on the main Bot (an owner who removes it keeps it removed). */
export function grantCoding(ctx: Ctx): void {
  ctx.skills.ensureBuiltin(CODING_SKILL, DESCRIPTION, codingBody())
  if (kvGet(ctx.db, FLAG) === '1') return
  const main = ctx.agents.list().find((a) => a.isMain)
  if (!main) return
  const skills = main.skills?.includes(CODING_SKILL) ? main.skills : [...(main.skills ?? []), CODING_SKILL]
  const plugins = main.plugins?.includes('coding') ? main.plugins : [...(main.plugins ?? []), 'coding']
  ctx.agents.update(main.id, { skills, plugins })
  kvSet(ctx.db, FLAG, '1')
}
