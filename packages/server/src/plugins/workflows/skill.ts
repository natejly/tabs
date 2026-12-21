import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { resourcePath } from '../../resources.js'
import { parseFrontmatter } from '../../skills.js'

export const AUTHORING_SKILL = 'tabs-workflows'
const file = () => resourcePath('docs', 'skills', AUTHORING_SKILL, 'SKILL.md')
/** The skill text as shipped (also what the authoring eval hands a model). */
export const authoringSkillText = (): string => fs.readFileSync(file(), 'utf8')

/** Every boot: pin the workflow authoring skill from docs/skills into the skill store. It is not switched on for any Bot: the owner turns it on where a Bot should write workflow files. */
export function migrateAuthoringSkill(ctx: Ctx): void {
  try {
    const { meta, body } = parseFrontmatter(authoringSkillText())
    ctx.skills.ensureBuiltin(AUTHORING_SKILL, String(meta.description ?? ''), body)
  } catch { /* a build without docs/ keeps going without the skill */ }
}
