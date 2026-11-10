/** The `mcpServers` block that Claude Desktop, Cursor and Claude Code's `.mcp.json` share. Parsing only: nothing runs until the owner confirms the form it fills. */
export type Pasted =
  | { name: string; kind: 'local'; command: string; args: string[]; env: Record<string, string> }
  | { name: string; kind: 'remote'; url: string; token?: string; ignored?: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function one(name: string, v: unknown): Pasted | string {
  if (!isObj(v)) return `"${name}" is not a server entry`
  if (typeof v.command === 'string' && v.command.trim()) {
    const args = v.args === undefined ? [] : Array.isArray(v.args) ? v.args.map((a) => String(a)) : null
    if (!args) return `"${name}": args must be a list`
    const env: Record<string, string> = {}
    if (v.env !== undefined) {
      if (!isObj(v.env)) return `"${name}": env must be name/value pairs`
      for (const [k, x] of Object.entries(v.env)) env[k] = String(x)
    }
    return { name, kind: 'local', command: v.command.trim(), args, env }
  }
  const url = typeof v.url === 'string' ? v.url : typeof v.serverUrl === 'string' ? v.serverUrl : ''
  if (url) {
    const headers = isObj(v.headers) ? v.headers : {}
    const auth = Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1]
    const bearer = typeof auth === 'string' ? /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1] : undefined
    const ignored = Object.keys(headers).filter((k) => !(k.toLowerCase() === 'authorization' && bearer))
    return { name, kind: 'remote', url, ...(bearer ? { token: bearer } : {}), ...(ignored.length ? { ignored } : {}) }
  }
  return `"${name}" has neither a command nor a url`
}

export function parseMcpJson(text: string): { servers: Pasted[]; error?: string } {
  let j: unknown
  try { j = JSON.parse(text) } catch { return { servers: [], error: 'That is not valid JSON' } }
  if (!isObj(j)) return { servers: [], error: 'Expected a JSON object' }
  const map = isObj(j.mcpServers) ? j.mcpServers : isObj(j.servers) ? j.servers : 'command' in j || 'url' in j ? { server: j } : j
  const servers: Pasted[] = []
  const problems: string[] = []
  for (const [name, v] of Object.entries(map)) { const r = one(name, v); typeof r === 'string' ? problems.push(r) : servers.push(r) }
  if (!servers.length) return { servers, error: problems[0] ?? 'No servers found. Paste a block that starts with { "mcpServers": ... }' }
  return { servers, ...(problems.length ? { error: problems.join('; ') } : {}) }
}
