import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { parseFrontmatter } from '../../skills.js'
import { resourcePath } from '../../resources.js'

export const OFFICE_SKILLS = ['pptx', 'pptx-edit', 'pptx-research-talk']
/** Word and Excel: the skills keep the render and recalculate check, which needs the Bot's own computer (box image, LibreOffice) and `deliver`. python_run can build the file with python-docx / openpyxl without one but cannot render or view it, so the skills still say stop without a computer. Same default-off as the decks. */
export const DOC_SKILLS = ['docx', 'xlsx']

/** Every boot: pin the deck, Word and Excel skills from the repo files. They are not granted to Bots any more (deck is off by default); existing grants stay and the owner adds them from Skills. */
export function migrateOfficeSkills(ctx: Ctx): void {
  for (const name of [...OFFICE_SKILLS, ...DOC_SKILLS]) {
    const { meta, body } = parseFrontmatter(fs.readFileSync(resourcePath('docs', 'skills', name, 'SKILL.md'), 'utf8'))
    ctx.skills.ensureBuiltin(name, String(meta.description ?? ''), body)
  }
}
