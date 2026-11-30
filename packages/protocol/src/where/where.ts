export type Where = 'mac' | 'box'

export const WHERE_LABEL: Record<Where, string> = { mac: 'A paired computer', box: "Bot's computer" }

const MAC_TOOLS = /^(host_|claude_code_|code(_status)?$)|^boathouse_browser$/
const BOX_TOOLS = /^box_|^(computer|browser)$/

/** Which machine a tool touches: the owner's Mac, the Bot's own box, or neither (memory, docs, web). */
export const toolWhere = (name: string): Where | undefined => (MAC_TOOLS.test(name) ? 'mac' : BOX_TOOLS.test(name) ? 'box' : undefined)

/** A background task's machine: `where` when set, else coding CLIs run on the Mac. */
export const taskWhere = (t: { where?: 'host' | 'box'; kind?: string }): Where | undefined => (t.where ? (t.where === 'host' ? 'mac' : 'box') : t.kind === 'cli' ? 'mac' : undefined)

const MAC_SAYS = /\bon my (?:own )?(?:mac|macbook|computer|laptop)\b/i
const BOX_SAYS = /\bon (?:your|the bot'?s?) (?:own )?(?:computer|box|laptop)\b/i

/** Owner text that says where to work. Both phrases at once is ambiguous: no override. Callers pass owner-authored text only. */
export function whereOverride(text: string): Where | undefined {
  const mac = MAC_SAYS.test(text)
  const box = BOX_SAYS.test(text)
  return mac === box ? undefined : mac ? 'mac' : 'box'
}
