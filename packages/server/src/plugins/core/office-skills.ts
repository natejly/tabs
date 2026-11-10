import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { parseFrontmatter } from '../../skills.js'
import { resourcePath } from '../../resources.js'

export const OFFICE_SKILLS = ['pptx', 'pptx-edit', 'pptx-research-talk']

/** Every boot: pin the deck skills from the repo files. They are not granted to Bots any more (deck is off by default); existing grants stay and the owner adds them from Skills. */
export function migrateOfficeSkills(ctx: Ctx): void {
  for (const name of OFFICE_SKILLS) {
    const { meta, body } = parseFrontmatter(fs.readFileSync(resourcePath('docs', 'skills', name, 'SKILL.md'), 'utf8'))
    ctx.skills.ensureBuiltin(name, String(meta.description ?? ''), body)
  }
}
