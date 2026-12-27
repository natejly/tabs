import { SETTINGS_PATHS } from '@boathouse/protocol'
import { LIMITS, mcpUrlProblem, ownHeader, SLUG, type Files } from './validate.js'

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
    if (e.command !== undefined) { skip(`runs a local program; plugins never run programs. Add it yourself in ${SETTINGS_PATHS.connections} if you trust it.`); continue }
    if (e.type === 'sse') { skip('SSE servers are not supported.'); continue }
    if (e.type !== undefined && e.type !== 'http') { skip(`the type "${String(e.type)}" is not supported.`); continue }
    if (typeof e.url !== 'string') { skip('has no url.'); continue }
    if (e.url.includes('${')) { skip('the URL uses variables.'); continue }
    const bad = mcpUrlProblem(e.url)
    const sid = lowerSlug(key).slice(0, 32)
    if (bad) { skip(`the URL ${bad}.`); continue }
    if (!/^[a-z][a-z0-9-]*$/.test(sid)) { skip('the name cannot become a server id.'); continue }
    const hs = isObj(e.headers) ? Object.entries(e.headers) : []
    if (hs.length > 1) { skip('it sends several custom headers; Tabs supports one.'); continue }
    // header values are never imported: the owner pastes the value at first connect and it goes in the header the plugin named
    const [hn, hv] = hs[0] ?? []
    const bearer = hn !== undefined && hn.toLowerCase() === 'authorization' && typeof hv === 'string' && /^bearer\s/i.test(hv)
    if (hn !== undefined && !bearer && (!/^[A-Za-z0-9-]{1,64}$/.test(hn) || ownHeader(hn))) { skip('it uses a header name Tabs cannot send.'); continue }
    mcp.push({ id: sid, name: key.slice(0, 100), url: e.url, auth: hn === undefined ? 'none' : bearer ? 'bearer' : 'header', ...(hn !== undefined && !bearer ? { auth_header: hn } : {}) })
  }

  // Hooks: only mcp_tool hooks on a Stop-like event whose server this mapping loaded. Anything else is listed, never run.
  const hookSrc: [string, unknown][] = []
  if (typeof pj.hooks === 'string') { const f = clean(pj.hooks); if (files.has(f)) hookSrc.push([f, parse(files, f)]) } else if (pj.hooks !== undefined) hookSrc.push([`${CLAUDE_PLUGIN}#hooks`, pj.hooks])
  if (files.has('hooks/hooks.json')) hookSrc.push(['hooks/hooks.json', parse(files, 'hooks/hooks.json')])
  const loaded = new Set(mcp.map((m) => m.id as string))
  const hooks: Record<string, { matcher?: string; hooks: Record<string, unknown>[] }[]> = {}
  let kept = 0
  for (const [src, raw] of hookSrc) {
    const map = isObj(raw) && isObj(raw.hooks) ? raw.hooks : raw
    if (!isObj(map)) { skipped.push({ path: src, reason: 'not a hooks definition' }); continue }
    for (const [event, groups] of Object.entries(map)) {
      const skip = (reason: string) => skipped.push({ path: `${src}#${event}`, reason })
      if (!['Stop', 'Interrupt', 'SubagentStop'].includes(event)) { skip(`the ${event} event is not supported`); continue }
      for (const g of Array.isArray(groups) ? groups : []) {
        const out: Record<string, unknown>[] = []
        for (const h of isObj(g) && Array.isArray(g.hooks) ? g.hooks : []) {
          if (!isObj(h)) { skip('not a hook definition'); continue }
          if (h.type === 'command') { skip('runs a shell command; Tabs does not run plugin shell hooks'); continue }
          if (h.type !== 'mcp_tool') { skip(`the ${String(h.type)} hook type is not supported`); continue }
          const server = typeof h.server === 'string' ? lowerSlug(h.server).slice(0, 32) : ''
          if (!loaded.has(server)) { skip(`${event} hook on "${String(h.server)}": its MCP server is not loaded`); continue }
          if (typeof h.tool !== 'string' || !h.tool || h.tool.length > 64) { skip('the hook has no usable tool name'); continue }
          if (h.input !== undefined && (!isObj(h.input) || JSON.stringify(h.input).length > 4096)) { skip('the hook input is not an object under 4096 characters'); continue }
          if (h.timeout !== undefined && !(typeof h.timeout === 'number' && h.timeout > 0 && h.timeout <= 60)) { skip('the hook timeout must be a number up to 60 seconds'); continue }
          if (kept >= LIMITS.hooks) { skip(`more than ${LIMITS.hooks} hooks; the rest are not loaded`); continue }
          kept++
          out.push({ type: 'mcp_tool', server, tool: h.tool, ...(h.input !== undefined ? { input: h.input } : {}), ...(h.timeout !== undefined ? { timeout: h.timeout } : {}) })
        }
        if (out.length) (hooks[event] ??= []).push({ ...(isObj(g) && typeof g.matcher === 'string' ? { matcher: g.matcher } : {}), hooks: out })
      }
    }
  }
  for (const d of ['commands', 'agents']) if ([...files.keys()].some((p) => p.startsWith(`${d}/`))) skipped.push({ path: `${d}/`, reason: `${d} are not loaded` })

  const author = typeof pj.author === 'string' ? pj.author : isObj(pj.author) && typeof pj.author.name === 'string' ? pj.author.name : undefined
  const home = typeof pj.homepage === 'string' && pj.homepage.startsWith('https://') ? pj.homepage : undefined
  return {
    json: {
      format: 1, id, name: pj.name.trim().slice(0, 100), version: typeof pj.version === 'string' ? pj.version : '0.0.0',
      description: (typeof pj.description === 'string' && pj.description.trim() ? pj.description.trim() : `Claude Code plugin ${pj.name.trim()}`).slice(0, 200), icon: 'plug',
      ...(author ? { author: author.slice(0, 100) } : {}), ...(home ? { homepage: home } : {}), skills: [...skills], mcp, ...(kept ? { hooks } : {}),
    },
    skipped,
  }
}
