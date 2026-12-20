import fs from 'node:fs'
import path from 'node:path'
import { parseFrontmatter } from '../skills.js'
import { S, str, type ToolDef } from './types.js'

/** The skill if it is enabled for this Bot and still matches its pinned hash (K3). */
function usable(name: string, c: Parameters<ToolDef['run']>[1]) {
  const enabled = (c.t.agent.skills ?? []).filter((n) => !(c.ctx.settings.get().disabledSkills ?? []).includes(n)) // Settings > Chat > Hidden skills
  if (!enabled.includes(name)) throw new Error(`skill failed because "${name}" is not one of your enabled skills (${enabled.join(', ') || 'none'}).`)
  const s = c.ctx.skills.verified(name)
  if (!s || !c.ctx.plugins.skillOk(s)) throw new Error(`skill failed because "${name}" changed since the owner installed it, so it is disabled until they review it. Don't retry; tell the owner.`)
  return s
}

const MAX_FILE = 200_000

export const skillTools: ToolDef[] = [
  {
    name: 'skill',
    readOnly: true,
    description: 'Load one of your enabled skills by name (listed in your instructions). Returns its instructions and the files that ship with it. Scripts are never run automatically; run them yourself on your computer if the skill says so.',
    properties: { name: S('Skill name') },
    required: ['name'],
    summary: (i) => `Load skill ${i.name}`,
    async run(i, c) {
      const name = str(i.name, 'name')
      const s = usable(name, c)
      const md = fs.readFileSync(path.join(c.ctx.skills.dir(name), 'SKILL.md'), 'utf8')
      const { body } = parseFrontmatter(md)
      const others = s.files.filter((f) => f !== 'SKILL.md')
      return `${body.trim()}\n\n---\nFiles in this skill (read with skill_file {name, path}): ${others.length ? others.join(', ') : 'none'}`
    },
  },
  {
    name: 'skill_file',
    readOnly: true,
    description: 'Read a file that ships with one of your enabled skills (a reference, template or script), by the path listed by the skill tool.',
    properties: { name: S('Skill name'), path: S('Relative path inside the skill folder') },
    required: ['name', 'path'],
    summary: (i) => `Read ${i.name}/${i.path}`,
    async run(i, c) {
      const name = str(i.name, 'name')
      const s = usable(name, c)
      const rel = str(i.path, 'path')
      if (!s.files.includes(rel)) throw new Error(`skill_file failed because "${rel}" is not in this skill. Files: ${s.files.join(', ')}.`)
      const abs = path.join(c.ctx.skills.dir(name), rel)
      if (!fs.lstatSync(abs).isFile()) throw new Error('skill_file failed because that is not a regular file.')
      const buf = fs.readFileSync(abs)
      if (buf.subarray(0, 4096).includes(0)) throw new Error('skill_file failed because that file is binary. Run it on your computer instead.')
      const text = buf.toString('utf8')
      return text.length > MAX_FILE ? `${text.slice(0, MAX_FILE)}\n[truncated: ${text.length} chars]` : text
    },
  },
]
