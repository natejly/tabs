import { mcpUrlProblem, SLUG, type Files } from './validate.js'

/** Claude Code plugin files that carry the definition; the only hidden paths a package may keep. */
export const CLAUDE_PLUGIN = '.claude-plugin/plugin.json'
export const CLAUDE_MCP = '.mcp.json'
export type Skipped = { path: string; reason: string }

const lowerSlug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const parse = (files: Files, p: string): unknown => { try { return JSON.parse(files.get(p)!.toString('utf8').replace(/^﻿/, '')) } catch { return undefined } }
const clean = (p: string): string => p.replace(/^(\.\/)+/, '').replace(/\/+$/, '')

/** Map a Claude Code plugin onto the declarative manifest. Pure: the result still goes through the same schema and rules. */
export function fromClaudePlugin(files: Files): { json: Record<string, unknown>; skipped: Skipped[] } | { problems: string[] } {
  const pj = parse(files, CLAUDE_PLUGIN)
  if (!isObj(pj)) return { problems: [`${CLAUDE_PLUGIN} is not valid JSON.`] }
  if (typeof pj.name !== 'string' || !pj.name.trim()) return { problems: [`${CLAUDE_PLUGIN}: name is required.`] }
  const id = lowerSlug(pj.name)
  if (!SLUG.test(id)) return { problems: [`${CLAUDE_PLUGIN}: the name "${pj.name}" cannot become a plugin id (2-32 characters: lowercase letters, digits and hyphens, starting with a letter).`] }
  const skipped: Skipped[] = []

  // Skills: a listed path is either one skill (it holds SKILL.md) or a folder of skills.
  const roots = (typeof pj.skills === 'string' ? [pj.skills] : Array.isArray(pj.skills) ? pj.skills.filter((s): s is string => typeof s === 'string') : ['skills']).map(clean)
  const skills = new Set<string>()
  for (const r of roots) {
    if (files.has(`${r}/SKILL.md`)) skills.add(r)
    else for (const p of files.keys()) { const m = p.startsWith(`${r}/`) && p.slice(r.length + 1).match(/^([^/]+)\/SKILL\.md$/); if (m) skills.add(`${r}/${m[1]}`) }
  }

  // MCP: remote http servers only.
  const defs: [string, unknown][] = []
  const addDefs = (v: unknown) => { if (isObj(v)) defs.push(...Object.entries(isObj(v.mcpServers) ? v.mcpServers : v)) }
  if (files.has(CLAUDE_MCP)) addDefs(parse(files, CLAUDE_MCP))
  if (typeof pj.mcpServers === 'string') { const f = clean(pj.mcpServers); if (files.has(f)) addDefs(parse(files, f)) } else if (pj.mcpServers !== undefined) addDefs({ mcpServers: pj.mcpServers })
  const mcp: Record<string, unknown>[] = []
  for (const [key, e] of defs) {
    const skip = (reason: string) => skipped.push({ path: `${CLAUDE_MCP}#${key}`, reason: `MCP server "${key}": ${reason}` })
    if (!isObj(e)) { skip('not a server definition'); continue }
    if (e.command !== undefined) { skip('runs a local program; plugins never run programs. Add it yourself in Apps › MCP if you trust it.'); continue }
    if (e.type === 'sse') { skip('SSE servers are not supported.'); continue }
    if (e.type !== undefined && e.type !== 'http') { skip(`the type "${String(e.type)}" is not supported.`); continue }
    if (typeof e.url !== 'string') { skip('has no url.'); continue }
    if (e.url.includes('${')) { skip('the URL uses variables.'); continue }
    const bad = mcpUrlProblem(e.url)
    const sid = lowerSlug(key).slice(0, 32)
    if (bad) { skip(`the URL ${bad}.`); continue }
    if (!/^[a-z][a-z0-9-]*$/.test(sid)) { skip('the name cannot become a server id.'); continue }
    mcp.push({ id: sid, name: key.slice(0, 100), url: e.url, auth: isObj(e.headers) && Object.keys(e.headers).length ? 'bearer' : 'none' }) // header values are never imported
  }

  if (pj.hooks !== undefined) skipped.push({ path: `${CLAUDE_PLUGIN}#hooks`, reason: 'hooks run shell commands; Boathouse does not run plugin hooks' })
  if (files.has('hooks/hooks.json')) skipped.push({ path: 'hooks/hooks.json', reason: 'hooks run shell commands; Boathouse does not run plugin hooks' })
  for (const d of ['commands', 'agents']) if ([...files.keys()].some((p) => p.startsWith(`${d}/`))) skipped.push({ path: `${d}/`, reason: `${d} are not loaded` })

  const author = typeof pj.author === 'string' ? pj.author : isObj(pj.author) && typeof pj.author.name === 'string' ? pj.author.name : undefined
  const home = typeof pj.homepage === 'string' && pj.homepage.startsWith('https://') ? pj.homepage : undefined
  return {
    json: {
      format: 1, id, name: pj.name.trim().slice(0, 100), version: typeof pj.version === 'string' ? pj.version : '0.0.0',
      description: (typeof pj.description === 'string' && pj.description.trim() ? pj.description.trim() : `Claude Code plugin ${pj.name.trim()}`).slice(0, 200), icon: 'plug',
      ...(author ? { author: author.slice(0, 100) } : {}), ...(home ? { homepage: home } : {}), skills: [...skills], mcp,
    },
    skipped,
  }
}
