import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { parseFrontmatter } from '../../skills.js'
import { resourcePath } from '../../resources.js'
import { grantOnce } from './guide.js'

export const APP_SKILL = 'how-boathouse-works'
const dir = () => resourcePath('docs', 'skills', APP_SKILL)

/** Every markdown file of the skill folder (flat), read from the repo. Also what the toolrefs test scans. */
export const appSkillFiles = (): Record<string, string> => Object.fromEntries(fs.readdirSync(dir()).filter((f) => f.endsWith('.md')).sort().map((f) => [f, fs.readFileSync(`${dir()}/${f}`, 'utf8')]))

/** Every boot: pin the app guide skill from docs/skills (SKILL.md plus its area files), then enable it once per Bot. */
export function migrateAppSkill(ctx: Ctx): void {
  const { ['SKILL.md']: md, ...files } = appSkillFiles()
  const { meta, body } = parseFrontmatter(md!)
  ctx.skills.ensureBuiltin(APP_SKILL, String(meta.description ?? ''), body, files)
  grantOnce(ctx, APP_SKILL, 'appskill.granted')
}
