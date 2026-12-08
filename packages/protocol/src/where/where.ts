export type Where = 'mac' | 'box'

export const WHERE_LABEL: Record<Where, string> = { mac: 'A paired computer', box: "Bot's computer" }

const MAC_TOOLS = /^(host_|code(_status)?$)|^boathouse_browser$/
const BOX_TOOLS = /^box_|^(computer|browser)$/

/** Which machine a tool touches (claude_code_* is session-specific, so none): the owner's Mac, the Bot's own box, or neither (memory, docs, web). */
export const toolWhere = (name: string): Where | undefined => (MAC_TOOLS.test(name) ? 'mac' : BOX_TOOLS.test(name) ? 'box' : undefined)

/** Plain "where it ran" text for a tool line: the named device, the Bot's own computer for box tools, nothing for a paired computer with no device named (the line already says what ran). */
export function toolWhereText(name: string, input?: unknown): string | undefined {
  const device = input && typeof input === 'object' ? (input as { device?: unknown }).device : undefined
  if (typeof device === 'string' && device.trim()) return `on ${device.trim()}`
  return toolWhere(name) === 'box' ? "on Bot's computer" : undefined
}

/** A background task's machine: `where` when set. A coding CLI (kind 'cli') runs on the computer its session picked, so it claims none. */
export const taskWhere = (t: { where?: 'host' | 'box'; kind?: string }): Where | undefined => (t.where ? (t.where === 'host' ? 'mac' : 'box') : undefined)

const MAC_SAYS = /\bon my (?:own )?(?:mac|macbook|computer|laptop)\b/i
const BOX_SAYS = /\bon (?:your|the bot'?s?) (?:own )?(?:computer|box|laptop)\b/i

/** Owner text that says where to work. Both phrases at once is ambiguous: no override. Callers pass owner-authored text only. */
export function whereOverride(text: string): Where | undefined {
  const mac = MAC_SAYS.test(text)
  const box = BOX_SAYS.test(text)
  return mac === box ? undefined : mac ? 'mac' : 'box'
}
