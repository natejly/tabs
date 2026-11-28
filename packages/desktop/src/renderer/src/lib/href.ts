/** `chat/<agentId>?entry=<entryId>` */
export function parseHref(href: string): { agentId: string; entryId?: string } | null {
  const m = /^chat\/([^?]+)(?:\?entry=(.+))?$/.exec(href)
  return m ? { agentId: m[1]!, ...(m[2] ? { entryId: m[2] } : {}) } : null
}
