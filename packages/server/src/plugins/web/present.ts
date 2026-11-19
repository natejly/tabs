import type { Presentation } from '@boathouse/protocol'

/** Domain + path as an item; href only for http(s). An unparseable URL is shown raw. */
export function urlItem(url: string): NonNullable<Presentation['items']>[number] {
  try {
    const u = new URL(url)
    const http = u.protocol === 'http:' || u.protocol === 'https:'
    return { icon: 'globe', primary: u.host || u.protocol, secondary: `${u.pathname}${u.search}`, ...(http ? { href: u.href } : {}) }
  } catch {
    return { icon: 'globe', primary: url }
  }
}
