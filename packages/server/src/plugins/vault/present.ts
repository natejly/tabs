import type { Presentation } from '@boathouse/protocol'
import type { ToolDef } from '../../tools/types.js'
import { urlItem } from '../web/present.js'
import { PLACEHOLDER } from './resolve.js'

/** vault_http card: which saved secrets (names only) go to which host. Values never appear. */
export const presentVaultHttp: NonNullable<ToolDef['present']> = async (_ctx, i): Promise<Presentation> => {
  const url = String(i.url ?? '')
  const site = urlItem(url)
  const names = [...new Set([...JSON.stringify([i.url, i.headers, i.body]).matchAll(PLACEHOLDER)].map((m) => m[1]))]
  const headers = Object.keys((i.headers ?? {}) as object)
  const fields = [{ label: 'Method', value: String(i.method ?? 'GET').toUpperCase() }]
  if (headers.length) fields.push({ label: 'Headers', value: headers.join(', ') })
  if (typeof i.body === 'string' && i.body) fields.push({ label: 'Body', value: `${i.body.length} characters` })
  return {
    title: names.length ? 'Send a request using saved secrets?' : 'Send a web request?',
    items: [site, ...names.map((n) => ({ icon: 'key', primary: n, secondary: `sent to ${site.primary}` }))],
    fields,
  }
}
